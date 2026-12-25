import { and, eq, inArray } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addDays } from "@/lib/coaching/weeks";
import { coachingRelationships, weeklyReviews } from "@/lib/db/schema";
import { appRouter } from "@/server/api/root";
import { createTestDatabase } from "@/test/db";
import { createTestContext } from "@/test/server-context";
import { createWorld, type Person, type RelationshipName } from "./testing/world";

/** Monday weeks in Lisbon. On Tuesday 4 August the last ended one is 27 July. */
const START = "2026-07-06";
const LAST = "2026-07-27";
const TUESDAY = "2026-08-04T10:00:00Z";
const past = new Date("2026-06-01T10:00:00Z");

describe.skipIf(!process.env.TEST_DATABASE_URL)("the feedback someone was given", () => {
  const { db, pool } = process.env.TEST_DATABASE_URL
    ? createTestDatabase()
    : ({} as ReturnType<typeof createTestDatabase>);
  const world = createWorld(db, "d1000000");
  const { person, relationship } = world;
  const at = (now: string) => vi.useFakeTimers({ toFake: ["Date"], now: new Date(now) });
  const read = (name: Person, date: string | null = null) =>
    appRouter
      .createCaller(createTestContext({ db, userId: person[name] }))
      .checkin.reviews({ date });
  const texts = async (name: Person) =>
    (await read(name)).reviews.map(({ feedback }) => feedback);
  const reviewed = (
    name: RelationshipName,
    weekStart: string,
    more: Partial<typeof weeklyReviews.$inferInsert> = {}
  ) =>
    db.insert(weeklyReviews).values({
      relationshipId: relationship[name],
      weekStart,
      feedback: `${name} ${weekStart}`,
      reviewedAt: past,
      reviewedVersion: "1-invented",
      updatedAt: past,
      ...more,
    });
  const change = (
    weekStart: string,
    values: Partial<typeof weeklyReviews.$inferInsert>,
    name: RelationshipName = "active"
  ) =>
    db
      .update(weeklyReviews)
      .set(values)
      .where(
        and(
          eq(weeklyReviews.relationshipId, relationship[name]),
          eq(weeklyReviews.weekStart, weekStart)
        )
      );
  const terms = (
    values: Partial<typeof coachingRelationships.$inferInsert>,
    name: RelationshipName = "active"
  ) =>
    db
      .update(coachingRelationships)
      .set(values)
      .where(eq(coachingRelationships.id, relationship[name]));

  beforeEach(async () => {
    await world.seed();
    const all = Object.values(relationship);
    await db.delete(weeklyReviews).where(inArray(weeklyReviews.relationshipId, all));
    at(TUESDAY);
    const lisbon = { timeZone: "Europe/Lisbon", checkinWeekday: 1, startDate: START };
    await terms(lisbon);
    await terms(lisbon, "former");
  });
  afterEach(() => void vi.useRealTimers());
  afterAll(async () => {
    await world.clean();
    await pool.end();
  });

  it("stays with them after the end, while they are invited again, and after a later start", async () => {
    for (const name of ["former", "returning", "active", "sibling"] as const) {
      await reviewed(name, START);
    }
    await terms({ startDate: LAST });
    expect(await texts("formerClient")).toEqual([`former ${START}`]);
    expect(await texts("returningClient")).toEqual([`returning ${START}`]);
    expect(await texts("client")).toEqual([`active ${START}`]);
  });

  it("is nothing for someone who never had a coach, or whose coach wrote nothing", async () => {
    await reviewed("active", START);
    const nothing = { reviews: [], earlier: null, latest: null, newCount: 0 };
    expect(await read("solo")).toEqual(nothing);
    expect(await read("coachActive")).toEqual(nothing);
    expect(await read("sibling")).toEqual(nothing);
  });

  it("names the coach of each, in one order for one week", async () => {
    for (const name of ["ended", "invited", "active"] as const) await reviewed(name, START);
    const first = await read("client");
    expect(first.reviews.map(({ feedback, coachName }) => [feedback, coachName])).toEqual([
      [`ended ${START}`, "d1000000-coachEnded-display"],
      [`invited ${START}`, "d1000000-coachInvited-display"],
      [`active ${START}`, "d1000000-coachActive-display"],
    ]);
    // The same row, whatever the order in which the database finds them.
    await change(START, { updatedAt: new Date() }, "ended");
    expect(await read("client")).toEqual(first);
  });

  // The harness cannot see this one: no value of the draft is in the answer.
  it("says nothing of a draft, also not by what is left out", async () => {
    // One more than an answer holds.
    const weeks = Array.from({ length: 13 }, (_, n) => addDays("2026-07-20", -7 * n));
    for (const weekStart of weeks) await reviewed("active", weekStart);
    const before = await read("client");
    expect(before.reviews).toHaveLength(12);
    await reviewed("active", LAST, {
      feedback: null,
      reviewedAt: null,
      reviewedVersion: null,
      draft: "Not ready",
      updatedAt: new Date(),
    });
    for (const draft of ["Newer", ""]) {
      await change("2026-07-20", { draft, updatedAt: new Date() });
      expect(await read("client")).toEqual(before);
    }
  });

  it("says that a week can be changed, as long as their check-in offers it", async () => {
    const canChange = async (name: Person = "client") =>
      (await read(name)).reviews.map((one) => one.canChange);
    await reviewed("active", LAST);
    expect(await canChange()).toEqual([false]);
    await change(LAST, { reopenedAt: past });
    expect(await canChange()).toEqual([true]);
    expect((await read("client")).latest).toMatchObject({ canChange: true });
    at("2026-08-09T22:59:00Z"); // Sunday 23:59 in Lisbon.
    expect(await canChange()).toEqual([true]);
    at("2026-08-09T23:01:00Z");
    expect(await canChange()).toEqual([false]);
    await terms({ timeZone: "America/Sao_Paulo" }); // Still Sunday.
    expect(await canChange()).toEqual([true]);
  });

  it("offers no change of a week from before a later start, or after the end", async () => {
    await reviewed("active", LAST, { reopenedAt: past });
    await reviewed("former", LAST, { reopenedAt: past });
    await terms({ startDate: "2026-08-02" }); // The last day of the week.
    expect((await read("client")).reviews).toMatchObject([{ canChange: true }]);
    await terms({ startDate: "2026-08-03" });
    expect((await read("client")).reviews).toMatchObject([{ canChange: false }]);
    expect((await read("formerClient")).reviews).toMatchObject([{ canChange: false }]);
  });

  it("comes in pages that lose and repeat nothing, also when two coaches share a week", async () => {
    // The twelfth and the thirteenth row are about one week.
    const weeks = Array.from({ length: 16 }, (_, n) => addDays(LAST, -7 * n));
    for (const weekStart of weeks) await reviewed("active", weekStart);
    await reviewed("ended", weeks[11]);
    const first = await read("client");
    expect(first.reviews.map(({ weekStart }) => weekStart)).toEqual(weeks.slice(0, 11));
    expect(first.earlier).toBe(weeks[11]);
    const second = await read("client", first.earlier);
    expect(second.reviews.map(({ feedback }) => feedback)).toEqual([
      `ended ${weeks[11]}`,
      ...weeks.slice(11).map((weekStart) => `active ${weekStart}`),
    ]);
    expect(second.earlier).toBeNull();
    // What Home shows does not depend on the page.
    expect(second.latest).toEqual(first.latest);
  });

  it("has no more pages when the last one is full", async () => {
    const weeks = Array.from({ length: 12 }, (_, n) => addDays(LAST, -7 * n));
    for (const weekStart of weeks) await reviewed("active", weekStart);
    const { reviews, earlier } = await read("client");
    expect(reviews).toHaveLength(12);
    expect(earlier).toBeNull();
  });

  it("tells which text came last, also when it is about an older week", async () => {
    await reviewed("active", LAST, { reviewedAt: new Date("2026-08-01T10:00:00Z") });
    await reviewed("active", "2026-07-20", { reviewedAt: new Date("2026-08-02T10:00:00Z") });
    expect((await read("client")).latest).toMatchObject({ weekStart: "2026-07-20" });
    // A mark without a word does not cover what the coach wrote.
    const reviewedAt = new Date("2026-08-03T10:00:00Z");
    await reviewed("active", "2026-07-13", { feedback: null, reviewedAt });
    const { latest, newCount } = await read("client");
    expect(latest).toMatchObject({ weekStart: "2026-07-20", isNew: true });
    expect(newCount).toBe(3);
    // Once the text is no longer new, or without any, it is the latest mark.
    at("2026-08-09T11:00:00Z");
    expect((await read("client")).latest).toMatchObject({ weekStart: "2026-07-13", isNew: true });
    at(TUESDAY);
    await db
      .update(weeklyReviews)
      .set({ feedback: null })
      .where(eq(weeklyReviews.relationshipId, relationship.active));
    expect((await read("client")).latest).toMatchObject({ weekStart: "2026-07-13", feedback: null });
  });

  it("does not hide a week that was opened again behind an older text", async () => {
    await reviewed("active", "2026-07-13");
    const reviewedAt = new Date("2026-08-03T10:00:00Z");
    await reviewed("active", LAST, { feedback: null, reviewedAt, reopenedAt: reviewedAt });
    const opened = { weekStart: LAST, feedback: null, canChange: true, isNew: true };
    expect((await read("client")).latest).toMatchObject(opened);
    // A text that is new too comes first, and the week is still among the answers.
    await change("2026-07-13", { reviewedAt: new Date("2026-08-02T10:00:00Z") });
    const { latest, reviews } = await read("client");
    expect(latest).toMatchObject({ weekStart: "2026-07-13", canChange: false });
    expect(reviews[0]).toMatchObject(opened);
  });

  it("is new for seven days after the mark, and again after the next one", async () => {
    const isNew = async () => {
      const { reviews, latest, newCount } = await read("client");
      expect(latest!.isNew).toBe(reviews[0].isNew);
      expect(newCount).toBe(reviews.filter((one) => one.isNew).length);
      return reviews[0].isNew;
    };
    await reviewed("active", LAST, { reviewedAt: new Date("2026-08-03T10:00:00Z") });
    // Of another client, so it counts for nobody here.
    await reviewed("sibling", LAST, { reviewedAt: new Date("2026-08-03T10:00:00Z") });
    expect(await isNew()).toBe(true);
    at("2026-08-10T09:59:00Z");
    expect(await isNew()).toBe(true);
    at("2026-08-10T10:01:00Z");
    expect(await isNew()).toBe(false);
    await change(LAST, { reviewedAt: new Date("2026-08-10T10:00:00Z") });
    expect(await isNew()).toBe(true);
  });
});
