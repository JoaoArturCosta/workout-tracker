import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import {
  coachingRelationships,
  dailyCheckins,
  dailyTargets,
  weeklyCheckins,
  weeklyReviews,
  workoutSessions,
} from "@/lib/db/schema";
import { createTestDatabase } from "@/test/db";
import { clientIdInput, findCoach, findSubject } from "./access";
import { listAllDays, listAllWeeklies, listOlderWeeklies } from "./checkins";
import { listAllTargets } from "./profiles";
import { listAllReviews } from "./reviews";
import { createWorld } from "./testing/world";
import { listWorkouts } from "./training";

const past = new Date("2026-06-01T10:00:00Z");
const SCORES = { adherence: 8, hunger: 4, sleepQuality: 7, energy: 6, stress: 3, drive: 9 };
/** Longer than either coaching, so only the start date can hide something. */
const span = { from: "2026-07-01", to: "2026-07-31" };

describe.skipIf(!process.env.TEST_DATABASE_URL)("a read for several clients at once", () => {
  const { db, pool } = process.env.TEST_DATABASE_URL
    ? createTestDatabase()
    : ({} as ReturnType<typeof createTestDatabase>);
  const world = createWorld(db, "d3000000");
  const { person, relationship } = world;

  const subjects = async () => {
    const coach = (await findCoach(db, person.coachActive))!;
    const find = async (id: string) =>
      (await findSubject(db, coach, clientIdInput.parse(id)))!;
    return { client: await find(person.client), sibling: await find(person.sibling) };
  };

  // The same rows for both, and for someone who is neither of them.
  beforeEach(async () => {
    await world.seed();
    await world.seedAthletes();
    const people = [person.client, person.sibling, person.otherClient];
    const rows = [relationship.active, relationship.sibling, relationship.other, relationship.ended];
    await db.delete(weeklyReviews).where(inArray(weeklyReviews.relationshipId, rows));
    await db.delete(weeklyCheckins).where(inArray(weeklyCheckins.relationshipId, rows));
    await db.delete(dailyTargets).where(inArray(dailyTargets.relationshipId, rows));
    await db.insert(dailyCheckins).values(
      people.flatMap((userId) =>
        ["2026-07-07", "2026-07-15"].map((localDate) => ({ userId, localDate, updatedAt: past }))
      )
    );
    await db.insert(workoutSessions).values(
      people.flatMap((userId) =>
        // Half an hour either side of 14 July in Lisbon, where Tokyo is on that day already.
        ["2026-07-13T22:30:00Z", "2026-07-13T23:30:00Z"].map((startTime) => ({
          userId,
          templateId: world.athleteIds.client.templateId,
          templateName: startTime,
          status: "Completed" as const,
          startTime: new Date(startTime),
        }))
      )
    );
    const weeks = rows.flatMap((relationshipId) =>
      ["2026-07-06", "2026-07-13"].map((weekStart) => ({
        relationshipId,
        weekStart,
        updatedAt: past,
      }))
    );
    await db.insert(weeklyCheckins).values(weeks.map((week) => ({ ...week, ...SCORES })));
    await db.insert(weeklyReviews).values(weeks);
    await db.insert(dailyTargets).values(
      rows.map((relationshipId) => ({
        relationshipId,
        effectiveFrom: "2026-07-06",
        updatedAt: past,
      }))
    );
    const terms = { checkinWeekday: 1, startDate: "2026-07-14" };
    await db
      .update(coachingRelationships)
      .set({ ...terms, timeZone: "Europe/Lisbon" })
      .where(eq(coachingRelationships.id, relationship.active));
    await db
      .update(coachingRelationships)
      .set({ ...terms, startDate: "2026-07-06", timeZone: "Asia/Tokyo" })
      .where(eq(coachingRelationships.id, relationship.sibling));
  });
  afterAll(async () => {
    await world.clean();
    await pool.end();
  });

  it("applies the start date of each of them, whatever dates it is asked for", async () => {
    const { client, sibling } = await subjects();
    const both = [client, sibling];
    const spans = both.map((subject) => ({ subject, ...span }));
    const days = await listAllDays(db, spans);
    expect(days.map(({ userId, localDate }) => [userId, localDate]).sort()).toEqual([
      [person.client, "2026-07-15"],
      [person.sibling, "2026-07-07"],
      [person.sibling, "2026-07-15"],
    ]);
    const older = both.map((subject) => ({ subject, from: "2026-07-20", to: span.to }));
    for (const rows of [
      await listAllWeeklies(db, spans),
      await listOlderWeeklies(db, older),
      await listAllReviews(db, both),
    ]) {
      expect(rows.map((row) => [row.relationshipId, row.weekStart]).sort()).toEqual([
        [relationship.active, "2026-07-13"],
        [relationship.sibling, "2026-07-06"],
        [relationship.sibling, "2026-07-13"],
      ]);
    }
    const targets = await listAllTargets(db, both);
    expect(targets.map((row) => row.relationshipId).sort()).toEqual([
      relationship.active,
      relationship.sibling,
    ]);
    const workouts = await listWorkouts(db, spans);
    const times = (id: string) => workouts.get(id)!.map(({ templateName }) => templateName);
    expect(times(person.client)).toEqual(["2026-07-13T23:30:00Z"]);
    expect(times(person.sibling)).toEqual(["2026-07-13T23:30:00Z", "2026-07-13T22:30:00Z"]);
    expect([...workouts.keys()].sort()).toEqual([person.client, person.sibling]);
  });

  it("reads the answers of the weeks it is asked for, and only the dates of the older ones", async () => {
    const { sibling } = await subjects();
    const spanOf = (from: string, to: string) => [{ subject: sibling, from, to }];
    const last = await listAllWeeklies(db, spanOf("2026-07-13", "2026-07-19"));
    expect(last).toEqual([
      {
        relationshipId: relationship.sibling,
        weekStart: "2026-07-13",
        ...SCORES,
        summary: null,
        updatedAt: past,
      },
    ]);
    expect(await listAllWeeklies(db, spanOf("2026-07-06", "2026-07-12"))).toMatchObject([
      { weekStart: "2026-07-06" },
    ]);
    // Each week is in one of the two reads.
    expect(await listOlderWeeklies(db, spanOf("2026-07-13", "2026-07-19"))).toEqual([
      { relationshipId: relationship.sibling, weekStart: "2026-07-06" },
    ]);
  });

  it("reads no text of a review, only whether there is a draft", async () => {
    const { client } = await subjects();
    const marked = { feedback: "Published", reviewedAt: past, reviewedVersion: "1-x" };
    for (const [draft, is] of [
      ["Not published", true],
      ["", false],
      [null, null],
    ]) {
      await db
        .update(weeklyReviews)
        .set({ ...marked, draft: draft as string | null })
        .where(eq(weeklyReviews.relationshipId, relationship.active));
      expect(await listAllReviews(db, [client])).toEqual([
        {
          relationshipId: relationship.active,
          weekStart: "2026-07-13",
          draft: is,
          reviewedAt: past,
          reopenedAt: null,
          reviewedVersion: "1-x",
        },
      ]);
    }
  });

  it("ends each span on the calendar of its own client", async () => {
    const { client, sibling } = await subjects();
    const until = { from: "2026-07-01", to: "2026-07-13" };
    await db
      .update(coachingRelationships)
      .set({ startDate: "2026-07-06" })
      .where(eq(coachingRelationships.id, relationship.active));
    const { client: earlier } = await subjects();
    expect(client.since).not.toBe(earlier.since);
    const workouts = await listWorkouts(db, [
      { subject: earlier, ...until },
      { subject: sibling, ...until },
    ]);
    // 23:30 of the 13th in Lisbon, and the 14th in Tokyo.
    expect(workouts.get(person.client)!.map(({ localDate }) => localDate)).toEqual(["2026-07-13"]);
    expect(workouts.get(person.sibling)).toEqual([]);
  });

  it("reads nobody's rows for no client", async () => {
    expect(await listAllDays(db, [])).toEqual([]);
    expect(await listAllWeeklies(db, [])).toEqual([]);
    expect(await listOlderWeeklies(db, [])).toEqual([]);
    expect(await listAllTargets(db, [])).toEqual([]);
    expect(await listAllReviews(db, [])).toEqual([]);
    expect(await listWorkouts(db, [])).toEqual(new Map());
  });
});
