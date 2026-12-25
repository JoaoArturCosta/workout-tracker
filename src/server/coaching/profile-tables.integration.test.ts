import { eq, getTableName, sql } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/pg-core";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import {
  CHECKIN_DATE_LIMIT,
  DAY_LIMITS,
  EFFECTIVE_FROM_LIMIT,
  INTAKE_LIMITS,
  NOTES_LIMITS,
  SCORE_LIMITS,
  TARGET_LIMITS,
  type Limit,
} from "@/lib/coaching/limits";
import {
  clientProfiles,
  coachNotes,
  dailyCheckins,
  dailyTargets,
  users,
  weeklyCheckins,
  weeklyReviews,
} from "@/lib/db/schema";
import { readPostgresError } from "@/server/effect/postgres-error";
import { createTestDatabase } from "@/test/db";
import { edgesOf } from "./testing/edges";
import { createWorld } from "./testing/world";

const TABLES = [
  { table: clientProfiles, limits: INTAKE_LIMITS },
  { table: coachNotes, limits: NOTES_LIMITS },
  { table: dailyTargets, limits: { ...TARGET_LIMITS, effectiveFrom: EFFECTIVE_FROM_LIMIT } },
  { table: dailyCheckins, limits: { ...DAY_LIMITS, localDate: CHECKIN_DATE_LIMIT } },
  { table: weeklyCheckins, limits: { ...SCORE_LIMITS, weekStart: CHECKIN_DATE_LIMIT } },
  { table: weeklyReviews, limits: { weekStart: CHECKIN_DATE_LIMIT } },
];

describe.skipIf(!process.env.TEST_DATABASE_URL)("the tables about a client", () => {
  const { db, pool } = process.env.TEST_DATABASE_URL
    ? createTestDatabase()
    : ({} as ReturnType<typeof createTestDatabase>);
  const world = createWorld(db, "c7000000");
  const { person, relationship } = world;

  const day = { userId: person.client, localDate: "2026-11-02", updatedAt: new Date() };
  beforeEach(async () => {
    await world.seed();
    await db.insert(dailyCheckins).values(day);
  });
  afterAll(async () => {
    await world.clean();
    await pool.end();
  });

  /** The name of the constraint that refused the statement. */
  const refusedBy = (statement: PromiseLike<unknown>) =>
    Promise.resolve(statement).then(
      () => "accepted",
      (error: unknown) => readPostgresError(error)?.constraint ?? error
    );
  /** The client's own rows. Only their days belong to them and to no relationship. */
  const mine = (table: (typeof TABLES)[number]["table"]) =>
    table === dailyCheckins
      ? eq(dailyCheckins.userId, person.client)
      : eq((table as typeof clientProfiles).relationshipId, relationship.active);
  /** Changes one row. Answers with it, or with the constraint that refused. */
  const change = async (table: (typeof TABLES)[number]["table"], values: object) => {
    const row =
      table === dailyTargets
        ? eq(dailyTargets.id, world.targetId("active", 0))
        : table === weeklyCheckins
          ? eq(weeklyCheckins.id, world.weeklyId("active", 0))
          : table === weeklyReviews
            ? eq(weeklyReviews.id, world.reviewId("active", 2))
            : mine(table);
    const statement = db.update(table).set(values).where(row).returning();
    return statement.then(
      ([changed]) => changed,
      (error: unknown) => readPostgresError(error)?.constraint ?? error
    );
  };

  const ranges = TABLES.flatMap(({ table, limits }) =>
    Object.entries(limits as Record<string, Limit>)
      .filter(([, limit]) => !("maxLength" in limit))
      .map(([field, limit]) => ({ name: getTableName(table), field, table, limit }))
  );
  it("has a range for every number and date of the six tables", () => {
    expect(ranges).toHaveLength(32);
  });
  it.each(ranges)("keeps $field of $name within its limit", async ({ name, field, table, limit }) => {
    const { inside, outside } = edgesOf(limit);
    for (const value of inside) {
      expect(await change(table, { [field]: value })).toMatchObject({ [field]: value });
    }
    for (const value of outside) {
      expect(await change(table, { [field]: value }), String(value)).toBe(
        `${name}_range_check`
      );
    }
  });

  it("takes a row without values, and still refuses one that is wrong", async () => {
    const none = (limits: object) =>
      Object.fromEntries(Object.keys(limits).map((field) => [field, null]));
    const intake = none(INTAKE_LIMITS);
    expect(await change(clientProfiles, intake)).toMatchObject(intake);
    expect(await change(clientProfiles, { ...intake, heightCm: 999 })).toBe(
      "client_profiles_range_check"
    );
    const notes = none(NOTES_LIMITS);
    expect(await change(coachNotes, notes)).toMatchObject(notes);
    const targets = none(TARGET_LIMITS);
    expect(await change(dailyTargets, targets)).toMatchObject(targets);
    expect(await change(dailyTargets, { ...targets, waterL: 21 })).toBe(
      "daily_targets_range_check"
    );
    const values = none(DAY_LIMITS);
    expect(await change(dailyCheckins, values)).toMatchObject(values);
    expect(await change(dailyCheckins, { ...values, steps: -1 })).toBe(
      "daily_checkins_range_check"
    );
    // The input needs every score. A not-null here would print the row if it failed.
    const answers = { ...none(SCORE_LIMITS), summary: null };
    expect(await change(weeklyCheckins, answers)).toMatchObject(answers);
    expect(await change(weeklyCheckins, { ...answers, drive: 11 })).toBe(
      "weekly_checkins_range_check"
    );
  });

  it("holds one set of targets for a week", async () => {
    const [row] = await db
      .select()
      .from(dailyTargets)
      .where(eq(dailyTargets.id, world.targetId("active", 0)));
    expect(await refusedBy(db.insert(dailyTargets).values({ ...row, id: undefined }))).toBe(
      "uq_daily_targets_week"
    );
  });

  it("holds one check-in for a day, and one for a week", async () => {
    expect(await refusedBy(db.insert(dailyCheckins).values(day))).toBe("uq_daily_checkins_day");
    const [row] = await db
      .select()
      .from(weeklyCheckins)
      .where(eq(weeklyCheckins.id, world.weeklyId("active", 0)));
    const again = { ...row, id: undefined };
    expect(await refusedBy(db.insert(weeklyCheckins).values(again))).toBe(
      "uq_weekly_checkins_week"
    );
  });

  it("holds one review for a week", async () => {
    const [row] = await db
      .select()
      .from(weeklyReviews)
      .where(eq(weeklyReviews.id, world.reviewId("active", 0)));
    const again = { ...row, id: undefined };
    expect(await refusedBy(db.insert(weeklyReviews).values(again))).toBe(
      "uq_weekly_reviews_week"
    );
  });

  const time = new Date("2026-11-10T09:00:00Z");
  const NEW = { feedback: null, reviewedAt: null, reopenedAt: null, reviewedVersion: null };
  const MARKED = { ...NEW, reviewedAt: time, reviewedVersion: "1-invented" };
  it.each([
    ["nothing yet", NEW],
    ["a draft", { ...NEW, draft: "Invented" }],
    ["a mark without a text", MARKED],
    ["a mark with a text", { ...MARKED, feedback: "Invented" }],
    ["a week that was opened again", { ...MARKED, feedback: "Invented", reopenedAt: time }],
  ])("takes a review with %s", async (_, values) => {
    expect(await change(weeklyReviews, values)).toMatchObject(values);
  });
  it.each([
    ["a mark that does not say what was seen", { ...MARKED, reviewedVersion: null }],
    ["what was seen without a mark", { ...MARKED, reviewedAt: null }],
    ["feedback before the first mark", { ...NEW, feedback: "Invented" }],
    ["a week opened again before the first mark", { ...NEW, reopenedAt: time }],
  ])("refuses a review with %s", async (_, values) => {
    expect(await change(weeklyReviews, values)).toBe("weekly_reviews_state_check");
  });

  it("goes with the client's account", async () => {
    const left = () =>
      Promise.all(
        TABLES.map(({ table }) => db.$count(table, mine(table)))
      );
    expect(await left()).toEqual([1, 1, 2, 1, 2, 3]);
    await db.delete(users).where(eq(users.id, person.client));
    expect(await left()).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it("is closed to the public data API", async () => {
    const names = TABLES.map(({ table }) => getTableConfig(table).name);
    const { rows } = await db.execute(sql`
      select relname, relrowsecurity,
        (select count(*)::int from pg_policy where polrelid = c.oid) as policies
      from pg_class c where relkind = 'r' and relname in ${names} order by relname`);
    expect(rows).toEqual(
      names.sort().map((relname) => ({ relname, relrowsecurity: true, policies: 0 }))
    );
  });
});
