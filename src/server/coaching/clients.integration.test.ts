import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { coachingConsents, coachingRelationships } from "@/lib/db/schema";
import { appRouter } from "@/server/api/root";
import { createTestDatabase } from "@/test/db";
import { createTestContext } from "@/test/server-context";
import {
  checkinWeekday,
  createWorld,
  RELATIONSHIPS,
  START_DATE,
  type Person,
  type RelationshipName,
} from "./testing/world";

describe.skipIf(!process.env.TEST_DATABASE_URL)("coach.clients", () => {
  const { db, pool } = process.env.TEST_DATABASE_URL
    ? createTestDatabase()
    : ({} as ReturnType<typeof createTestDatabase>);
  const block = "c3000000";
  const world = createWorld(db, block);
  const { person, relationship } = world;
  const as = (name: Person) =>
    appRouter.createCaller(createTestContext({ db, userId: person[name] })).coach.clients;

  beforeEach(world.seed);
  afterAll(async () => {
    await world.clean();
    await pool.end();
  });

  // Whole answers, so a field that appears fails the test.
  const listed = (name: RelationshipName) => ({
    relationshipId: relationship[name],
    clientId: null,
    status: RELATIONSHIPS[name].status,
    label: `${block}-${name}-label`,
    startDate: START_DATE,
    checkinWeekday: checkinWeekday(name),
    inviteExpiresAt:
      RELATIONSHIPS[name].status === "Invited" ? expect.any(Date) : null,
    name: null,
    email: null,
    nextPaymentDate: null,
  });
  const active = (name: "active" | "sibling" | "other") => {
    const client = RELATIONSHIPS[name].client;
    return {
      ...listed(name),
      clientId: person[client],
      name: `${block}-${client}-name`,
      email: `${client}@${block}.invalid`,
      nextPaymentDate: world.paymentDate(name),
    };
  };

  it("lists the coach's own rows, and the account only while Active", async () => {
    expect(await as("coachActive").list()).toEqual([
      active("active"),
      listed("former"),
      listed("open"),
      listed("returning"),
      active("sibling"),
    ]);
    expect(await as("coachOther").list()).toEqual([active("other")]);
    expect(await as("coachNone").list()).toEqual([]);
  });

  it("reads one client", async () => {
    expect(await as("coachActive").get({ clientId: person.client })).toEqual({
      name: `${block}-client-name`,
      email: `client@${block}.invalid`,
      startDate: START_DATE,
      checkinWeekday: checkinWeekday("active"),
    });
  });

  it("ends the relationship, and the next request is refused", async () => {
    const coach = as("coachActive");
    const clientId = person.client;
    const before = Date.now();
    expect(await coach.end({ clientId })).toEqual({ ok: true });

    const [row] = await db
      .select()
      .from(coachingRelationships)
      .where(eq(coachingRelationships.id, relationship.active));
    expect(row).toMatchObject({
      status: "Ended",
      clientId,
      endedBy: person.coachActive,
      consentVersion: "2027-01",
    });
    expect(row.endedAt!.getTime()).toBeGreaterThanOrEqual(before);
    const consents = await db
      .select()
      .from(coachingConsents)
      .where(eq(coachingConsents.relationshipId, relationship.active));
    expect(consents).toMatchObject([
      { endedAt: row.endedAt, endedBy: person.coachActive },
    ]);

    const refused = { code: "NOT_FOUND", message: "CLIENT_NOT_FOUND" };
    await expect(coach.get({ clientId })).rejects.toMatchObject(refused);
    await expect(coach.end({ clientId })).rejects.toMatchObject(refused);
    expect((await coach.list())[0]).toEqual({ ...listed("active"), status: "Ended" });
    // The other client is untouched.
    expect(await coach.get({ clientId: person.sibling })).toMatchObject({
      name: `${block}-sibling-name`,
    });
  });
});
