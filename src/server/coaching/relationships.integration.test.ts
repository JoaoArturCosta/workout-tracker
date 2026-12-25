import { asc, eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { CONSENT_VERSION } from "@/lib/coaching";
import { coachingConsents, coachingRelationships } from "@/lib/db/schema";
import { appRouter } from "@/server/api/root";
import { createTestDatabase } from "@/test/db";
import { createTestContext, createUnauthenticatedTestContext } from "@/test/server-context";
import { hashInviteToken } from "./invite-token";
import { untilBlockedBy } from "./testing/locks";
import {
  checkinWeekday,
  createWorld,
  RELATIONSHIPS,
  START_DATE,
  type Person,
  type RelationshipName,
} from "./testing/world";

const DAY = 86_400_000;

describe.skipIf(!process.env.TEST_DATABASE_URL)("coaching relationships", () => {
  const { db, pool } = process.env.TEST_DATABASE_URL
    ? createTestDatabase()
    : ({} as ReturnType<typeof createTestDatabase>);
  const block = "c4000000";
  const world = createWorld(db, block);
  const { person, relationship, token } = world;

  beforeEach(world.seed);
  afterAll(async () => {
    await world.clean();
    await pool.end();
  });

  const as = (name: Person) =>
    appRouter.createCaller(createTestContext({ db, userId: person[name] }));
  const signedOut = () => appRouter.createCaller(createUnauthenticatedTestContext(db));
  const invites = as("coachActive").coach.invites;

  const read = async (id: string) => {
    const [row] = await db
      .select()
      .from(coachingRelationships)
      .where(eq(coachingRelationships.id, id));
    return row ?? null;
  };
  const stored = (name: RelationshipName) => read(relationship[name]);
  const consentsOf = (name: RelationshipName) =>
    db
      .select()
      .from(coachingConsents)
      .where(eq(coachingConsents.relationshipId, relationship[name]))
      .orderBy(asc(coachingConsents.consentedAt));
  const setRow = (
    name: RelationshipName,
    values: Partial<typeof coachingRelationships.$inferInsert>
  ) =>
    db
      .update(coachingRelationships)
      .set(values)
      .where(eq(coachingRelationships.id, relationship[name]));
  const refusal = (call: Promise<unknown>) =>
    call.then(
      () => "allowed",
      (error) => ({ status: error.code, code: error.cause?.code })
    );
  const conflict = (code: string) => ({ status: "CONFLICT", code });
  const notFound = (code: string) => ({ status: "NOT_FOUND", code });
  const stateChanged = conflict("INVITE_STATE_CHANGED");

  /** The invite as its page shows it, and the consent the person gives. */
  const seen = (name: RelationshipName) => ({
    token: token(name),
    consentVersion: CONSENT_VERSION,
    startDate: START_DATE,
    checkinWeekday: checkinWeekday(name),
    locale: "pt-PT" as const,
    timeZone: "Europe/Lisbon",
  });
  const accept = (name: Person, invite: RelationshipName, changes = {}) =>
    as(name).coaching.invite.accept({ ...seen(invite), ...changes });

  describe("the coach's invites", () => {
    it("creates one with a link that works", async () => {
      const before = Date.now();
      const terms = { label: "New", startDate: START_DATE, checkinWeekday: 3 };
      const made = await invites.create(terms);
      expect(Object.keys(made).sort()).toEqual([
        "inviteExpiresAt",
        "relationshipId",
        "token",
      ]);
      expect(await read(made.relationshipId)).toEqual({
        id: made.relationshipId,
        coachId: person.coachActive,
        clientId: null,
        status: "Invited",
        clientLabel: "New",
        inviteTokenHash: hashInviteToken(made.token),
        inviteExpiresAt: made.inviteExpiresAt,
        startDate: START_DATE,
        checkinWeekday: 3,
        timeZone: null,
        consentVersion: null,
        consentedAt: null,
        createdAt: expect.any(Date),
        acceptedAt: null,
        endedAt: null,
        endedBy: null,
      });
      const lifetime = made.inviteExpiresAt.getTime() - before;
      expect(lifetime).toBeGreaterThanOrEqual(14 * DAY);
      expect(lifetime).toBeLessThan(14 * DAY + 60_000);
      expect(await signedOut().coaching.invite.read({ token: made.token })).toMatchObject({
        checkinWeekday: 3,
      });
    });

    it("edits an open invite and leaves its link", async () => {
      const before = await stored("open");
      const startDate = new Date(Date.now() + 7 * DAY).toISOString().slice(0, 10);
      const change = { label: "Renamed", startDate, checkinWeekday: 7 };
      expect(
        await invites.update({ relationshipId: relationship.open, ...change })
      ).toEqual({
        relationshipId: relationship.open,
        clientId: null,
        status: "Invited",
        ...change,
        inviteExpiresAt: before!.inviteExpiresAt,
        name: null,
        email: null,
        nextPaymentDate: null,
      });
      expect(await stored("open")).toEqual({
        ...before,
        clientLabel: "Renamed",
        startDate,
        checkinWeekday: 7,
      });
    });

    it("keeps the Check-in day of a former client", async () => {
      const relationshipId = relationship.returning;
      const before = await stored("returning");
      const day = checkinWeekday("returning");
      const change = { relationshipId, label: "Renamed", startDate: START_DATE };
      expect(
        await refusal(invites.update({ ...change, checkinWeekday: (day % 7) + 1 }))
      ).toEqual(conflict("CHECKIN_DAY_FIXED"));
      expect(await stored("returning")).toEqual(before);

      const startDate = new Date(Date.now()).toISOString().slice(0, 10);
      await invites.update({ ...change, startDate, checkinWeekday: day });
      expect(await stored("returning")).toEqual({
        ...before,
        clientLabel: "Renamed",
        startDate,
      });
    });

    it.each(["open", "returning"] as const)(
      "makes a new link for %s, also after it expired",
      async (name) => {
        await setRow(name, { inviteExpiresAt: new Date(Date.now() - 1) });
        const before = await stored(name);
        const made = await invites.renew({ relationshipId: relationship[name] });
        expect(await stored(name)).toEqual({
          ...before,
          inviteTokenHash: hashInviteToken(made.token),
          inviteExpiresAt: made.inviteExpiresAt,
        });
        expect(made.inviteExpiresAt.getTime()).toBeGreaterThan(Date.now() + 13 * DAY);
        const visitor = signedOut().coaching.invite;
        expect(await refusal(visitor.read({ token: token(name) }))).toEqual(
          notFound("INVITE_NOT_VALID")
        );
        expect(await visitor.read({ token: made.token })).toBeTruthy();
      }
    );

    it("cancels a first invite by deleting it", async () => {
      expect(await invites.cancel({ relationshipId: relationship.open })).toEqual({
        ok: true,
      });
      expect(await stored("open")).toBeNull();
      expect(
        await refusal(invites.cancel({ relationshipId: relationship.open }))
      ).toEqual(notFound("RELATIONSHIP_NOT_FOUND"));
    });

    it("cancels a former client's invite and keeps their row", async () => {
      const before = await stored("returning");
      await invites.cancel({ relationshipId: relationship.returning });
      expect(await stored("returning")).toEqual({
        ...before,
        status: "Ended",
        inviteTokenHash: null,
        inviteExpiresAt: null,
      });
    });

    it("invites a former client again on the same row", async () => {
      await setRow("former", { endedBy: person.formerClient });
      const before = await stored("former");
      const startDate = new Date(Date.now()).toISOString().slice(0, 10);
      const made = await invites.reinvite({
        relationshipId: relationship.former,
        startDate,
      });
      expect(made.relationshipId).toBe(relationship.former);
      expect(await stored("former")).toEqual({
        ...before,
        status: "Invited",
        startDate,
        inviteTokenHash: hashInviteToken(made.token),
        inviteExpiresAt: made.inviteExpiresAt,
        consentVersion: null,
        consentedAt: null,
        acceptedAt: null,
        endedBy: null,
      });

      await accept("formerClient", "former", { token: made.token, startDate });
      expect(await stored("former")).toMatchObject({
        status: "Active",
        clientId: person.formerClient,
        timeZone: "Europe/Lisbon",
        endedAt: null,
      });
    });

    it("keeps the earlier consent through a new invite and its cancellation", async () => {
      const earlier = await consentsOf("former");
      expect(earlier).toHaveLength(1);
      const relationshipId = relationship.former;
      const startDate = new Date(Date.now()).toISOString().slice(0, 10);

      await invites.reinvite({ relationshipId, startDate });
      expect(await consentsOf("former")).toEqual(earlier);
      await invites.update({
        relationshipId,
        label: "Renamed",
        startDate,
        checkinWeekday: checkinWeekday("former"),
      });
      await invites.renew({ relationshipId });
      expect(await consentsOf("former")).toEqual(earlier);
      await invites.cancel({ relationshipId });
      expect(await consentsOf("former")).toEqual(earlier);

      const { token } = await invites.reinvite({ relationshipId, startDate });
      await accept("formerClient", "former", { token, startDate, locale: "en" });
      const both = await consentsOf("former");
      expect(both).toEqual([
        earlier[0],
        expect.objectContaining({ startDate, locale: "en", endedAt: null }),
      ]);
      await as("formerClient").coaching.end({ relationshipId });
      expect((await consentsOf("former"))[0]).toEqual(earlier[0]);
    });

    // Every action on every state that the tests above do not allow.
    it.each([
      ["update", "active"],
      ["update", "former"],
      ["renew", "active"],
      ["renew", "former"],
      ["cancel", "active"],
      ["cancel", "former"],
      ["reinvite", "open"],
      ["reinvite", "returning"],
      ["reinvite", "active"],
    ] as const)("refuses %s when the row is %s", async (action, name) => {
      const relationshipId = relationship[name];
      const before = await stored(name);
      const terms = { startDate: START_DATE, checkinWeekday: checkinWeekday(name) };
      const calls = {
        update: () => invites.update({ relationshipId, label: "x", ...terms }),
        renew: () => invites.renew({ relationshipId }),
        cancel: () => invites.cancel({ relationshipId }),
        reinvite: () => invites.reinvite({ relationshipId, startDate: START_DATE }),
      };
      expect(await refusal(calls[action]())).toEqual(stateChanged);
      expect(await stored(name)).toEqual(before);
    });
  });

  describe("reading a link", () => {
    const shown = (name: RelationshipName) => ({
      coachName: `${block}-${RELATIONSHIPS[name].coach}-display`,
      startDate: START_DATE,
      checkinWeekday: checkinWeekday(name),
      consentVersion: CONSENT_VERSION,
    });

    it("shows a visitor the coach and the terms, and nothing else", async () => {
      for (const name of ["open", "returning"] as const) {
        expect(await signedOut().coaching.invite.read({ token: token(name) })).toEqual({
          ...shown(name),
          viewer: null,
        });
      }
    });

    it.each([
      ["solo", "open", null, false],
      ["coachNone", "open", null, false],
      ["returningClient", "returning", null, true],
      ["coachActive", "open", "OWN_INVITE", false],
      ["solo", "returning", "INVITE_FOR_ANOTHER_ACCOUNT", false],
      ["client", "open", "HAS_COACH", false],
      ["otherClient", "open", "HAS_COACH", false],
      ["client", "invited", "HAS_COACH", true],
      ["formerClient", "open", "FORMER_CLIENT", false],
      ["returningClient", "open", "FORMER_CLIENT", false],
    ] as const)(
      "tells %s on the link %s: %s",
      async (name, invite, problem, returning) => {
        const answer = await as(name).coaching.invite.read({ token: token(invite) });
        expect(answer).toEqual({ ...shown(invite), viewer: { problem, returning } });
        // Accepting it gives the same answer.
        const before = await stored(invite);
        const accepted = await refusal(accept(name, invite));
        expect(accepted).toEqual(problem ? conflict(problem) : "allowed");
        if (problem) expect(await stored(invite)).toEqual(before);
      }
    );

    it("gives the same answer for every link that does not work", async () => {
      await accept("solo", "invitedOpen");
      await invites.cancel({ relationshipId: relationship.open });
      await invites.cancel({ relationshipId: relationship.returning });
      const links = {
        guessed: "x".repeat(43),
        malformed: "not a link",
        long: "x".repeat(5_000),
        empty: "",
        used: token("invitedOpen"),
        cancelled: token("open"),
        cancelledAgain: token("returning"),
      };
      for (const link of Object.values(links)) {
        const terms = { ...seen("open"), token: link };
        const expected = notFound("INVITE_NOT_VALID");
        expect(await refusal(signedOut().coaching.invite.read({ token: link }))).toEqual(
          expected
        );
        expect(await refusal(as("coachNone").coaching.invite.accept(terms))).toEqual(
          expected
        );
      }
    });

    it("says that a link expired", async () => {
      await setRow("open", { inviteExpiresAt: new Date(Date.now() - 1) });
      const expired = { status: "PRECONDITION_FAILED", code: "INVITE_EXPIRED" };
      expect(
        await refusal(signedOut().coaching.invite.read({ token: token("open") }))
      ).toEqual(expired);
      expect(await refusal(accept("solo", "open"))).toEqual(expired);
      expect((await stored("open"))!.status).toBe("Invited");
    });
  });

  describe("accepting", () => {
    it("records the consent and uses up the link", async () => {
      const before = await stored("open");
      const start = Date.now();
      expect(await accept("solo", "open")).toEqual({
        coachName: `${block}-coachActive-display`,
      });
      const after = await stored("open");
      expect(after).toEqual({
        ...before,
        status: "Active",
        clientId: person.solo,
        inviteTokenHash: null,
        inviteExpiresAt: null,
        timeZone: "Europe/Lisbon",
        consentVersion: CONSENT_VERSION,
        consentedAt: expect.any(Date),
        acceptedAt: after!.consentedAt,
      });
      expect(await consentsOf("open")).toEqual([
        {
          id: expect.any(String),
          relationshipId: relationship.open,
          consentVersion: CONSENT_VERSION,
          locale: "pt-PT",
          coachName: `${block}-coachActive-display`,
          startDate: START_DATE,
          checkinWeekday: checkinWeekday("open"),
          timeZone: "Europe/Lisbon",
          consentedAt: after!.consentedAt,
          endedAt: null,
          endedBy: null,
        },
      ]);
      expect(after!.consentedAt!.getTime()).toBeGreaterThanOrEqual(start);
      expect(await refusal(accept("solo", "open"))).toEqual(notFound("INVITE_NOT_VALID"));
    });

    it.each([
      ["consent text", { consentVersion: "2026-12" }],
      ["start date", { startDate: "2026-12-25" }],
      ["Check-in day", { checkinWeekday: (checkinWeekday("open") % 7) + 1 }],
    ])("is refused when the %s changed", async (_, changes) => {
      const before = await stored("open");
      expect(await refusal(accept("solo", "open", changes))).toEqual(
        conflict("INVITE_CHANGED")
      );
      expect(await stored("open")).toEqual(before);
      expect(await consentsOf("open")).toEqual([]);
    });

    it.each([
      ["a zone nobody knows", { timeZone: "Europe/Atlantis" }],
      ["an offset", { timeZone: "+01:00" }],
      ["no zone", { timeZone: "" }],
      ["a language we do not have", { locale: "fr" }],
    ])("is an input error with %s", async (_, changes) => {
      const before = await stored("open");
      expect(await refusal(accept("solo", "open", changes))).toMatchObject({
        status: "BAD_REQUEST",
      });
      expect(await stored("open")).toEqual(before);
    });
  });

  describe("at the same time", () => {
    it("one link takes one of two accounts", async () => {
      const results = await Promise.all([
        refusal(accept("solo", "open")),
        refusal(accept("coachNone", "open")),
      ]);
      expect(results).toContain("allowed");
      expect(results).toContainEqual(notFound("INVITE_NOT_VALID"));
    });

    it("one account takes one of two coaches", async () => {
      const results = await Promise.all([
        refusal(accept("solo", "open")),
        refusal(accept("solo", "invitedOpen")),
      ]);
      expect(results).toContain("allowed");
      expect(results).toContainEqual(conflict("HAS_COACH"));
    });

    /** Runs `call` while another transaction has changed a row and not committed. */
    const during = async (
      id: string,
      change: string,
      values: unknown[],
      call: () => Promise<unknown>
    ) => {
      const other = await pool.connect();
      try {
        await other.query("begin");
        const { rows } = await other.query("select pg_backend_pid() as pid");
        await other.query(
          `update coaching_relationships set ${change} where id = $1`,
          [id, ...values]
        );
        const result = refusal(call());
        await untilBlockedBy(pool, rows[0].pid);
        await other.query("commit");
        return await result;
      } finally {
        other.release();
      }
    };
    const activate = `status = 'Active', client_id = $2, consent_version = 'x',
      time_zone = 'Europe/Lisbon', consented_at = now(), accepted_at = now(), ended_at = null,
      invite_token_hash = null, invite_expires_at = null`;
    const ended = `status = 'Ended', client_id = $2, ended_at = now(), time_zone = 'Europe/Lisbon',
      invite_token_hash = null, invite_expires_at = null`;

    // The first check cannot see these. The constraint does.
    it("another coach's accept wins", async () => {
      expect(
        await during(relationship.invitedOpen, activate, [person.solo], () => accept("solo", "open"))
      ).toEqual(conflict("HAS_COACH"));
      expect((await stored("open"))!.status).toBe("Invited");
    });

    it("an earlier relationship with the same coach wins", async () => {
      const { relationshipId } = await invites.create({
        label: "Second",
        startDate: START_DATE,
        checkinWeekday: 1,
      });
      expect(
        await during(relationshipId, ended, [person.solo], () => accept("solo", "open"))
      ).toEqual(conflict("FORMER_CLIENT"));
    });

    it("an accept that waits for the coach's edit is refused", async () => {
      const later = new Date(Date.now() + DAY).toISOString().slice(0, 10);
      expect(
        await during(relationship.open, "start_date = $2", [later], () =>
          accept("solo", "open")
        )
      ).toEqual(conflict("INVITE_CHANGED"));
    });

    it("an edit that waits for the accept is refused", async () => {
      expect(
        await during(relationship.open, activate, [person.solo], () =>
          invites.update({
            relationshipId: relationship.open,
            label: "x",
            startDate: START_DATE,
            checkinWeekday: 1,
          })
        )
      ).toEqual(stateChanged);
      expect((await stored("open"))!.clientLabel).toBe(`${block}-open-label`);
    });

    it("the client's end that waits for the coach's end changes nothing", async () => {
      expect(
        await during(
          relationship.active,
          "status = 'Ended', ended_at = now(), ended_by = $2",
          [person.coachActive],
          () => as("client").coaching.end({ relationshipId: relationship.active })
        )
      ).toEqual(notFound("RELATIONSHIP_NOT_FOUND"));
      expect((await stored("active"))!.endedBy).toBe(person.coachActive);
    });
  });

  describe("the client", () => {
    it("sees their coach only while Active", async () => {
      const none = { coach: null, relationship: null };
      expect(await as("client").coaching.status()).toEqual({
        coach: null,
        relationship: {
          relationshipId: relationship.active,
          coachName: `${block}-coachActive-display`,
          startDate: START_DATE,
          checkinWeekday: checkinWeekday("active"),
        },
      });
      expect(await as("solo").coaching.status()).toEqual(none);
      expect(await as("formerClient").coaching.status()).toEqual(none);
      expect(await as("returningClient").coaching.status()).toEqual(none);
      expect(await as("coachActive").coaching.status()).toEqual({
        coach: { displayName: `${block}-coachActive-display` },
        relationship: null,
      });
    });

    it("ends it, and the coach's next request is refused", async () => {
      const before = await stored("active");
      const [consent] = await consentsOf("active");
      const others = await consentsOf("sibling");
      const { coaching } = as("client");
      expect(await coaching.end({ relationshipId: relationship.active })).toEqual({
        ok: true,
      });
      expect(await stored("active")).toEqual({
        ...before,
        status: "Ended",
        endedAt: expect.any(Date),
        endedBy: person.client,
      });
      const { endedAt } = (await stored("active"))!;
      expect(await consentsOf("active")).toEqual([
        { ...consent, endedAt, endedBy: person.client },
      ]);
      expect(await consentsOf("sibling")).toEqual(others);
      expect(
        await refusal(as("coachActive").coach.clients.get({ clientId: person.client }))
      ).toEqual(notFound("CLIENT_NOT_FOUND"));
      expect(
        await refusal(coaching.end({ relationshipId: relationship.active }))
      ).toEqual(notFound("RELATIONSHIP_NOT_FOUND"));
    });
  });
});
