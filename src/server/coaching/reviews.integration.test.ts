import { and, eq } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addDays } from "@/lib/coaching/weeks";
import {
  coachingRelationships,
  dailyCheckins,
  dailyTargets,
  sessionExercises,
  sessionSets,
  users,
  weeklyCheckins,
  weeklyReviews,
  workoutSessions,
} from "@/lib/db/schema";
import { appRouter } from "@/server/api/root";
import { createTestDatabase } from "@/test/db";
import { createTestContext } from "@/test/server-context";
import { ClientWeekOutput } from "./outputs";
import { createWorld, type Person, type RelationshipName } from "./testing/world";

const SCORES = { adherence: 8, hunger: 4, sleepQuality: 7, energy: 6, stress: 3, drive: 9 };
const NO_TARGETS = {
  steps: null,
  caloriesKcal: null,
  proteinG: null,
  carbsG: null,
  fatG: null,
  sleepHours: null,
  cardioMinutesWeek: null,
  workoutsWeek: null,
  waterL: null,
};
const past = new Date("2026-06-01T10:00:00Z");
/** Monday weeks in Lisbon from 6 July. The one under review is 27 July to 2 August. */
const START = "2026-07-06";
const BEFORE = "2026-07-20";
const WEEK = "2026-07-27";
const CURRENT = "2026-08-03";
const TUESDAY = "2026-08-04T10:00:00Z";

describe.skipIf(!process.env.TEST_DATABASE_URL)("weekly reviews", { timeout: 60_000 }, () => {
  const { db, pool } = process.env.TEST_DATABASE_URL
    ? createTestDatabase({ max: 12 })
    : ({} as ReturnType<typeof createTestDatabase>);
  const world = createWorld(db, "cf000000");
  const { person, relationship } = world;
  const as = (name: Person) =>
    appRouter.createCaller(createTestContext({ db, userId: person[name] }));
  const clientId = person.client;
  const { coach } = as("coachActive");
  const mine = as("client").checkin;
  const refusal = (answer: Promise<unknown>) =>
    answer.then(
      () => "accepted",
      (error: Error) => error.message
    );

  /** Sets the clock, and the terms of one relationship. */
  const at = async (
    now: string,
    { startDate = START, timeZone = "Europe/Lisbon", checkinWeekday = 1 } = {},
    name: RelationshipName = "active"
  ) => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(now) });
    await db
      .update(coachingRelationships)
      .set({ startDate, timeZone, checkinWeekday })
      .where(eq(coachingRelationships.id, relationship[name]));
  };
  const logDays = (days: Record<string, object>, userId = clientId) =>
    db.insert(dailyCheckins).values(
      Object.entries(days).map(([localDate, values]) => ({
        userId,
        localDate,
        ...values,
        updatedAt: past,
      }))
    );
  const changeDay = (localDate: string, values: object) =>
    db
      .update(dailyCheckins)
      .set(values)
      .where(and(eq(dailyCheckins.userId, clientId), eq(dailyCheckins.localDate, localDate)));
  const answered = (weekStart: string, name: RelationshipName = "active") =>
    db.insert(weeklyCheckins).values({
      relationshipId: relationship[name],
      weekStart,
      ...SCORES,
      summary: "Invented",
      updatedAt: past,
    });
  const changeAnswers = (values: object) =>
    db
      .update(weeklyCheckins)
      .set(values)
      .where(eq(weeklyCheckins.relationshipId, relationship.active));
  const setTargets = (effectiveFrom: string, steps: number) =>
    db.insert(dailyTargets).values({
      relationshipId: relationship.active,
      effectiveFrom,
      ...NO_TARGETS,
      steps,
      updatedAt: past,
    });
  const train = async (
    startTime: string,
    status: "Completed" | "Partial" | "Active" = "Completed"
  ) => {
    const [{ id }] = await db
      .insert(workoutSessions)
      .values({
        userId: clientId,
        templateId: world.athleteIds.client.templateId,
        templateName: "Invented",
        status,
        startTime: new Date(startTime),
      })
      .returning({ id: workoutSessions.id });
    return id;
  };
  const seen = (date: string | null = WEEK) => coach.reviews.week({ clientId, date });

  // Their rows of the test world lie in the months after these weeks, except the
  // reviews, the answers and the targets, which each test here sets itself.
  beforeEach(async () => {
    await world.seed();
    await world.seedAthletes();
    for (const table of [weeklyReviews, weeklyCheckins, dailyTargets]) {
      await db.delete(table).where(eq(table.relationshipId, relationship.active));
    }
    await at(TUESDAY);
    await logDays({
      "2026-07-26": { weightKg: 80.5, caloriesKcal: 2000 },
      "2026-07-27": { weightKg: 80, steps: 8000, caloriesKcal: 2100 },
      "2026-08-02": { weightKg: 79.5, steps: 9000 },
    });
    await answered(WEEK);
    await setTargets(START, 8000);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await world.clean();
    await pool.end();
  });

  describe("the version of a week", () => {
    const CHANGES: [what: string, isOther: boolean, change: () => Promise<unknown>][] = [
      ["nothing", false, async () => {}],
      ["a day of the week", true, () => logDays({ "2026-08-01": { proteinG: 100 } })],
      ["a value that is cleared", true, () => changeDay("2026-08-02", { steps: null })],
      ["the same values, saved again", false, () => changeDay("2026-08-02", { updatedAt: new Date() })],
      ["a day without a value", false, () => logDays({ "2026-07-30": { steps: null } })],
      ["a day of the next week", false, () => logDays({ "2026-08-04": { weightKg: 70 } })],
      ["a score", true, () => changeAnswers({ stress: 9 })],
      ["what they wrote about the week", true, () => changeAnswers({ summary: "Other" })],
      ["a weight of the week before", true, () => changeDay("2026-07-26", { weightKg: 90 })],
      // No number of this week uses it. It stands beside this one.
      ["the food of the week before", true, () => changeDay("2026-07-26", { caloriesKcal: 1 })],
      ["a day two weeks before", false, () => logDays({ "2026-07-19": { weightKg: 90 } })],
      ["a workout", true, () => train("2026-08-02T18:00:00Z")],
      ["a workout of the week before", true, () => train("2026-07-22T18:00:00Z")],
      ["a workout that is not finished", false, () => train("2026-08-02T18:00:00Z", "Active")],
      ["a workout of the next week", false, () => train("2026-08-03T18:00:00Z")],
      ["the targets of the week", true, () => setTargets(WEEK, 9999)],
      ["the targets of the next week", false, () => setTargets(CURRENT, 9999)],
      ["the coach's notes", false, () => coach.clients.updateNotes({ clientId, notes: "Other" })],
      [
        "the client's name",
        false,
        () => db.update(users).set({ name: "Other" }).where(eq(users.id, clientId)),
      ],
      [
        "a day of another client",
        false,
        () => logDays({ "2026-07-29": { weightKg: 60 } }, person.sibling),
      ],
      ["what they sent to another coach", false, () => answered(WEEK, "ended")],
    ];
    it.each(CHANGES)("after %s is another one: %s", async (_, isOther, change) => {
      const { version } = await seen();
      await change();
      expect((await seen()).version !== version).toBe(isOther);
    });

    it("is another one after a set of a workout changed", async () => {
      const sessionId = await train("2026-08-01T18:00:00Z");
      const [exercise] = await db
        .insert(sessionExercises)
        .values({
          sessionId,
          exerciseId: world.athleteIds.client.exerciseId,
          exerciseName: "Invented",
          orderIndex: 0,
          mode: "Reps",
          repsMin: 5,
          repsMax: 8,
        })
        .returning({ id: sessionExercises.id });
      const [set] = await db
        .insert(sessionSets)
        .values({
          sessionExerciseId: exercise.id,
          setNumber: 1,
          status: "Completed",
          completed: true,
          weight: "0",
          reps: 5,
          actualReps: 5,
          externalLoadKg: 60,
          completedAt: new Date("2026-08-01T18:10:00Z"),
        })
        .returning({ id: sessionSets.id });
      const { version, training } = await seen();
      expect(training.workouts[0].exercises[0].sets).toHaveLength(1);
      await db.update(sessionSets).set({ externalLoadKg: 62.5 }).where(eq(sessionSets.id, set.id));
      expect((await seen()).version).not.toBe(version);
    });

    it("does not follow the clock, and says nothing about a hidden day", async () => {
      const { version } = await seen();
      vi.setSystemTime(new Date("2026-09-20T10:00:00Z"));
      expect((await seen()).version).toBe(version);

      // A later start hides the first two days of the week.
      await at(TUESDAY, { startDate: "2026-07-29" });
      const later = (await seen()).version;
      expect(later).not.toBe(version);
      await changeDay("2026-07-27", { weightKg: 55 });
      await logDays({ "2026-07-28": { steps: 1 } });
      expect((await seen()).version).toBe(later);
    });

    it("is another one for another client and for another week, also when both are empty", async () => {
      await at(TUESDAY, {}, "sibling");
      const empty = async (id: string, date: string) => {
        const { week, training, version } = await coach.reviews.week({ clientId: id, date });
        expect({ days: week.days, workouts: training.workouts }).toEqual({ days: [], workouts: [] });
        return version;
      };
      const versions = [
        await empty(clientId, START),
        await empty(clientId, "2026-07-13"),
        await empty(person.sibling, START),
      ];
      expect(new Set(versions).size).toBe(3);
    });
  });

  describe("the week a coach reviews", () => {
    it("has the client's own numbers, in every week of the trend", async () => {
      await train("2026-07-20T18:00:00Z");
      await logDays({ "2026-07-08": { weightKg: 82, steps: 7000, cardioMinutes: 20 } });
      const { trend, week, current, first } = await seen();
      expect({ current, first }).toEqual({ current: CURRENT, first: START });
      expect(trend.map(({ weekStart, index }) => [weekStart, index])).toEqual([
        [START, 1],
        ["2026-07-13", 2],
        [BEFORE, 3],
        [WEEK, 4],
      ]);
      for (const { weekStart, summary, targets, checkin } of trend) {
        const own = await mine.week({ date: weekStart, today: "2026-08-04" });
        expect({ summary, targets, checkin }).toEqual({
          summary: own.summary,
          targets: own.targets,
          checkin: own.checkin,
        });
      }
      expect(ClientWeekOutput.parse(await mine.week({ date: WEEK, today: "2026-08-04" }))).toEqual(
        week
      );
      expect(trend.at(-1)!.summary).toEqual(week.summary);
    });

    it("has seven weeks before it at most, and the workouts of one", async () => {
      vi.setSystemTime(new Date("2026-10-06T10:00:00Z"));
      await train("2026-07-08T18:00:00Z");
      const last = await train("2026-09-22T18:00:00Z");
      await train("2026-09-20T18:00:00Z");
      const { trend, training } = await seen("2026-09-28");
      expect(trend.map(({ weekStart }) => weekStart)).toEqual(
        [7, 6, 5, 4, 3, 2, 1, 0].map((weeks) => addDays("2026-09-28", -7 * weeks))
      );
      expect(training.workouts.map(({ id }) => id)).toEqual([last]);
    });

    // Each week of the trend has its own row, or none.
    it("says of every week of the trend whether that one was reviewed", async () => {
      const relationshipId = relationship.active;
      const marked = { reviewedAt: past, reviewedVersion: "1-invented", updatedAt: past };
      await db.insert(weeklyReviews).values([
        { relationshipId, weekStart: START, ...marked },
        { relationshipId, weekStart: "2026-07-13", ...marked, reopenedAt: past },
        { relationshipId, weekStart: WEEK, draft: "Invented", updatedAt: past },
        { relationshipId, weekStart: CURRENT, updatedAt: past },
        // Another coach marked the one week that this coach did not.
        { relationshipId: relationship.ended, weekStart: BEFORE, ...marked },
      ]);
      const states = async (date: string) =>
        (await seen(date)).trend.map(({ review }) => review);
      expect(await states(WEEK)).toEqual(["reviewed", "reopened", "none", "draft"]);
      expect(await states("2026-07-13")).toEqual(["reviewed", "reopened"]);
      // A draft that was typed and cleared.
      expect((await states(CURRENT)).at(-1)).toBe("none");
      expect((await seen(CURRENT)).review).toMatchObject({ state: "none", text: "" });
    });

    it("starts at the start date, also inside a week", async () => {
      await at(TUESDAY, { startDate: "2026-07-29" });
      await train("2026-07-28T18:00:00Z");
      const { trend, week, training } = await seen();
      expect(trend.map(({ weekStart }) => weekStart)).toEqual([WEEK]);
      expect(week.days.map(({ localDate }) => localDate)).toEqual(["2026-08-02"]);
      expect(training).toMatchObject({ workouts: [], hasEarlier: false });
    });

    it("is one that the coaching covers, up to the current one", async () => {
      for (const date of ["2026-07-05", "2026-08-10", "2100-12-31", "2000-01-01"]) {
        expect({ date, answer: await refusal(seen(date)) }).toEqual({
          date,
          answer: "WEEK_NOT_THEIRS",
        });
      }
      expect((await seen(START)).week.weekStart).toBe(START);
      expect((await seen("2026-08-09")).week.weekStart).toBe(CURRENT);
      expect((await seen(null)).week.weekStart).toBe(CURRENT);
    });

    it("sends its queries at the same time", async () => {
      const query = pool.query.bind(pool) as (...args: unknown[]) => Promise<unknown>;
      let waiting = 0;
      let most = 0;
      vi.spyOn(pool, "query").mockImplementation((async (...args: unknown[]) => {
        most = Math.max(most, ++waiting);
        return query(...args).finally(() => waiting--);
      }) as never);
      await seen();
      expect(most).toBe(6);
    });
  });

  describe("what changed since the mark", () => {
    const changedSince = async () => (await seen()).review.changedSince;
    const marked = async (more: object = {}) => {
      const { version } = await seen();
      await db.insert(weeklyReviews).values({
        relationshipId: relationship.active,
        weekStart: WEEK,
        feedback: "Invented",
        reviewedAt: past,
        reviewedVersion: version,
        updatedAt: past,
        ...more,
      });
    };

    it("is said of a week that is closed", async () => {
      expect(await changedSince()).toBeNull();
      await marked();
      expect(await changedSince()).toBe(false);
      // No lock stops a workout that was offline.
      await train("2026-08-02T18:00:00Z");
      expect((await seen()).review).toEqual({
        state: "reviewed",
        text: "Invented",
        published: "Invented",
        reviewedAt: past,
        changedSince: true,
      });
    });

    it("is said of a week that was opened again", async () => {
      await marked({ reopenedAt: past });
      expect((await seen()).review).toMatchObject({ state: "reopened", changedSince: false });
      await changeDay("2026-08-02", { steps: 5 });
      expect((await seen()).review).toMatchObject({ state: "reopened", changedSince: true });
    });

    // A release that puts something else in the digest must not say that numbers moved.
    it("is not known when an older release made the version", async () => {
      const { version } = await seen();
      await marked({ reviewedVersion: version.replace(/^\d+-/, "0-") });
      expect(await changedSince()).toBeNull();
    });

    it("is not said of a draft", async () => {
      await db.insert(weeklyReviews).values({
        relationshipId: relationship.active,
        weekStart: WEEK,
        draft: "Invented",
        updatedAt: past,
      });
      expect((await seen()).review).toEqual({
        state: "draft",
        text: "Invented",
        published: null,
        reviewedAt: null,
        changedSince: null,
      });
    });
  });
});
