import { eq, inArray, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { coachingConsents, coachingRelationships, coachProfiles, users } from "@/lib/db/schema";
import { readPostgresError } from "@/server/effect/postgres-error";
import { createTestDatabase } from "@/test/db";
import { removeUsers } from "@/test/remove-users";

const coach = "c0000000-0000-4000-8000-000000000001";
const otherCoach = "c0000000-0000-4000-8000-000000000002";
const client = "c0000000-0000-4000-8000-000000000003";
const otherClient = "c0000000-0000-4000-8000-000000000004";
const everyone = [coach, otherCoach, client, otherClient];

type Row = typeof coachingRelationships.$inferInsert;
const now = new Date("2027-01-05T10:00:00Z");
const later = new Date("2027-01-19T10:00:00Z");

const common = {
  coachId: coach,
  clientLabel: "Rita",
  startDate: "2027-01-04",
  checkinWeekday: 1,
};
const invited = {
  ...common,
  status: "Invited",
  inviteTokenHash: "hash",
  inviteExpiresAt: later,
} satisfies Row;
const timeZone = "Europe/Lisbon";
const reinvited = { ...invited, clientId: client, timeZone, endedAt: now } satisfies Row;
const active = {
  ...common,
  status: "Active",
  clientId: client,
  timeZone,
  consentVersion: "2027-01",
  consentedAt: now,
  acceptedAt: now,
} satisfies Row;
const ended = { ...active, status: "Ended", endedAt: later, endedBy: client } satisfies Row;

describe.skipIf(!process.env.TEST_DATABASE_URL)("the coaching tables", () => {
  const { db, pool } = process.env.TEST_DATABASE_URL
    ? createTestDatabase()
    : ({} as ReturnType<typeof createTestDatabase>);

  const clean = async () => {
    await db
      .delete(coachingRelationships)
      .where(inArray(coachingRelationships.coachId, everyone));
    await db.delete(coachProfiles).where(inArray(coachProfiles.userId, everyone));
    await removeUsers(db, everyone);
  };
  beforeEach(async () => {
    await clean();
    await db
      .insert(users)
      .values(everyone.map((id) => ({ id, email: `${id}@coaching.invalid` })));
    await db.insert(coachProfiles).values([
      { userId: coach, displayName: "Coach One" },
      { userId: otherCoach, displayName: "Coach Two" },
    ]);
  });
  afterAll(async () => {
    await clean();
    await pool.end();
  });

  const add = (...rows: Row[]) =>
    db.insert(coachingRelationships).values(rows).returning();
  /** The name of the constraint that refused the statement. */
  const refusedBy = (statement: PromiseLike<unknown>) =>
    Promise.resolve(statement).then(
      () => "accepted",
      (error: unknown) => readPostgresError(error)?.constraint ?? error
    );

  it.each([
    ["an invite", invited],
    ["an invite for a former client", reinvited],
    ["an active relationship", active],
    ["an ended relationship", ended],
    ["one ended by an account that is gone", { ...ended, endedBy: null }],
    [
      "one whose second invite was cancelled",
      { ...reinvited, status: "Ended", inviteTokenHash: null, inviteExpiresAt: null },
    ],
    ["one that ended when it began", { ...ended, endedAt: now }],
  ] satisfies [string, Row][])("accepts %s", async (_name, row) => {
    expect(await refusedBy(add(row))).toBe("accepted");
  });

  it.each([
    ["Invited without a token", { ...invited, inviteTokenHash: null }],
    ["Invited without an expiry", { ...invited, inviteExpiresAt: null }],
    ["Invited for a client who never left", { ...reinvited, endedAt: null }],
    ["Invited after an end, without the client", { ...reinvited, clientId: null }],
    ["Invited with an old consent version", { ...reinvited, consentVersion: "v0" }],
    ["Invited with an old consent time", { ...reinvited, consentedAt: now }],
    ["Invited with an old accept time", { ...reinvited, acceptedAt: now }],
    ["a first invite with someone who ended it", { ...invited, endedBy: coach }],
    ["a second invite with someone who ended it", { ...reinvited, endedBy: client }],
    ["a first invite with a time zone", { ...invited, timeZone }],
    ["a former client's invite without a time zone", { ...reinvited, timeZone: null }],
    ["Active without a time zone", { ...active, timeZone: null }],
    ["Active without a client", { ...active, clientId: null }],
    ["Active without a consent version", { ...active, consentVersion: null }],
    ["Active without a consent time", { ...active, consentedAt: null }],
    ["Active without an accept time", { ...active, acceptedAt: null }],
    ["Active with a live token", { ...active, inviteTokenHash: "hash" }],
    ["Active with an expiry", { ...active, inviteExpiresAt: later }],
    ["Active with an end", { ...active, endedAt: later }],
    ["Active with someone who ended it", { ...active, endedBy: coach }],
    ["Ended without a client", { ...ended, clientId: null }],
    ["Ended without a time", { ...ended, endedAt: null }],
    ["Ended without a time zone", { ...ended, timeZone: null }],
    ["Ended without the consent version only", { ...ended, consentVersion: null }],
    ["Ended without the consent time only", { ...ended, consentedAt: null }],
    ["Ended without the accept time only", { ...ended, acceptedAt: null }],
    ["Ended with the consent version only", { ...ended, consentedAt: null, acceptedAt: null }],
    ["Ended before the consent", { ...ended, endedAt: new Date(now.getTime() - 1) }],
    ["Ended with a live token", { ...ended, inviteTokenHash: "hash" }],
    ["Ended with an expiry", { ...ended, inviteExpiresAt: later }],
  ] satisfies [string, Row][])("refuses %s", async (_name, row) => {
    expect(await refusedBy(add(row))).toBe("coaching_relationships_state_check");
  });

  it("refuses a coach as their own client", async () => {
    expect(await refusedBy(add({ ...active, clientId: coach }))).toBe(
      "coaching_relationships_not_self_check"
    );
  });

  it.each([0, 8])("refuses the Check-in day %i", async (checkinWeekday) => {
    expect(await refusedBy(add({ ...invited, checkinWeekday }))).toBe(
      "coaching_relationships_checkin_weekday_check"
    );
  });

  it("gives a client one coach at a time", async () => {
    await add(active);
    const second = { ...active, coachId: otherCoach };
    expect(await refusedBy(add(second))).toBe(
      "uq_coaching_relationships_active_client"
    );
    expect(await refusedBy(add({ ...ended, coachId: otherCoach }))).toBe("accepted");
    expect(await refusedBy(add({ ...active, clientId: otherClient }))).toBe("accepted");
  });

  it("keeps one row for a coach and a client", async () => {
    await add(ended);
    expect(await refusedBy(add(active))).toBe("uq_coaching_relationships_pair");
  });

  it("lets a coach have several open invites, each with its own link", async () => {
    await add(invited, { ...invited, inviteTokenHash: "second" });
    expect(await refusedBy(add(invited))).toBe("uq_coaching_relationships_invite_token");
  });

  it("makes a former client Active again only with a new consent", async () => {
    const [{ id }] = await add(reinvited);
    const change = (values: Partial<Row>) =>
      refusedBy(
        db
          .update(coachingRelationships)
          .set({
            status: "Active",
            inviteTokenHash: null,
            inviteExpiresAt: null,
            endedAt: null,
            ...values,
          })
          .where(eq(coachingRelationships.id, id))
      );
    expect(await change({})).toBe("coaching_relationships_state_check");
    expect(
      await change({ consentVersion: "2027-01", consentedAt: now, acceptedAt: now })
    ).toBe("accepted");
  });

  it("removes a deleted client's relationship and keeps the coach", async () => {
    await add(active);
    await db.delete(users).where(eq(users.id, client));
    const left = await db
      .select()
      .from(coachingRelationships)
      .where(eq(coachingRelationships.coachId, coach));
    expect(left).toEqual([]);
    expect(await refusedBy(db.delete(users).where(eq(users.id, coach)))).toBe(
      "coach_profiles_user_id_users_id_fk"
    );
  });

  it("refuses to delete a coach profile that has a relationship", async () => {
    await add(active);
    expect(
      await refusedBy(db.delete(coachProfiles).where(eq(coachProfiles.userId, coach)))
    ).toBe("coaching_relationships_coach_id_coach_profiles_user_id_fk");
  });

  describe("a consent", () => {
    const period = {
      consentVersion: "2027-01",
      locale: "pt-PT",
      coachName: "Coach One",
      startDate: "2027-01-04",
      checkinWeekday: 1,
      timeZone,
      consentedAt: now,
    };
    const agree = async (
      ...periods: Partial<typeof coachingConsents.$inferInsert>[]
    ) => {
      const [{ id }] = await add(active);
      const rows = periods.map((one) => ({ ...period, relationshipId: id, ...one }));
      return refusedBy(db.insert(coachingConsents).values(rows));
    };

    it("is open once for a relationship, beside those that ended", async () => {
      const closed = { endedAt: later, endedBy: client };
      expect(await agree(closed, closed, {})).toBe("accepted");
      await db.delete(coachingRelationships).where(eq(coachingRelationships.coachId, coach));
      expect(await agree({}, {})).toBe("uq_coaching_consents_open");
    });

    it.each([
      ["with someone who ended it and no time", { endedBy: client }],
      ["that ended before it began", { endedAt: new Date(now.getTime() - 1) }],
    ])("is refused %s", async (_name, values) => {
      expect(await agree(values)).toBe("coaching_consents_end_check");
    });

    it("goes with its relationship", async () => {
      expect(await agree({})).toBe("accepted");
      await db.delete(users).where(eq(users.id, client));
      const left = await db
        .select()
        .from(coachingConsents)
        .innerJoin(
          coachingRelationships,
          eq(coachingRelationships.id, coachingConsents.relationshipId)
        )
        .where(eq(coachingRelationships.coachId, coach));
      expect(left).toEqual([]);
    });
  });

  it("is closed to the public data API", async () => {
    const { rows } = await db.execute(sql`
      select relname, relrowsecurity,
        (select count(*)::int from pg_policy where polrelid = c.oid) as policies
      from pg_class c
      where relname in ('coach_profiles', 'coaching_consents', 'coaching_relationships') and relkind = 'r'
      order by relname`);
    expect(rows).toEqual([
      { relname: "coach_profiles", relrowsecurity: true, policies: 0 },
      { relname: "coaching_consents", relrowsecurity: true, policies: 0 },
      { relname: "coaching_relationships", relrowsecurity: true, policies: 0 },
    ]);
  });
});
