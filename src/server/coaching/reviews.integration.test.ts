import { and, asc, eq, inArray } from "drizzle-orm";
import { Client } from "pg";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CONSENT_VERSION } from "@/lib/coaching";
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
import { untilBlockedBy } from "./testing/locks";
import {
  checkinWeekday,
  createWorld,
  currentWeek,
  START_DATE,
  type Person,
  type RelationshipName,
} from "./testing/world";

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
/** How often everything that touches one week happens at the same time. */
const ROUNDS = 25;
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
  const changeAnswers = (values: object, weekStart = WEEK) =>
    db
      .update(weeklyCheckins)
      .set(values)
      .where(
        and(
          eq(weeklyCheckins.relationshipId, relationship.active),
          eq(weeklyCheckins.weekStart, weekStart)
        )
      );
  const setTargets = (effectiveFrom: string, steps: number) =>
    db.insert(dailyTargets).values({
      relationshipId: relationship.active,
      effectiveFrom,
      ...NO_TARGETS,
      steps,
      updatedAt: past,
    });
  /** Only the client has targets. They would tell two empty weeks apart. */
  const removeTargets = () =>
    db.delete(dailyTargets).where(eq(dailyTargets.relationshipId, relationship.active));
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
  /** Marks the week as the coach sees it now. */
  const mark = async (text = "Boa semana", was = "", weekStart = WEEK) => {
    const { version } = await seen(weekStart);
    return coach.reviews.mark({ clientId, weekStart, was, text, version });
  };
  const draft = (text: string, was = "", weekStart = WEEK) =>
    coach.reviews.saveDraft({ clientId, weekStart, was, text });
  const reopen = (weekStart = WEEK) => coach.reviews.reopen({ clientId, weekStart });
  /** Every review of this test world. */
  const stored = () =>
    db
      .select()
      .from(weeklyReviews)
      .where(inArray(weeklyReviews.relationshipId, Object.values(relationship)))
      .orderBy(asc(weeklyReviews.id));
  const mineOf = async () =>
    (await stored()).filter((row) => row.relationshipId === relationship.active);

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
    beforeEach(async () => void (await answered(BEFORE)));

    const CHANGES: [what: string, isOther: boolean, change: () => Promise<unknown>][] = [
      ["nothing", false, async () => {}],
      ["a day of the week", true, () => logDays({ "2026-08-01": { proteinG: 100 } })],
      ["a value that is cleared", true, () => changeDay("2026-08-02", { steps: null })],
      ["the same values, saved again", false, () => changeDay("2026-08-02", { updatedAt: new Date() })],
      ["a day without a value", false, () => logDays({ "2026-07-30": { steps: null } })],
      ["a day of the next week", false, () => logDays({ "2026-08-04": { weightKg: 70 } })],
      ["a score", true, () => changeAnswers({ stress: 9 })],
      ["what they wrote about the week", true, () => changeAnswers({ summary: "Other" })],
      // It stands beside the score of this week, and the note does not.
      ["a score of the week before", true, () => changeAnswers({ stress: 9 }, BEFORE)],
      ["what they wrote about the week before", false, () => changeAnswers({ summary: "Other" }, BEFORE)],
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

    // The inbox reads the rows of all clients at once, and may not come to another answer.
    it.each(CHANGES)("after %s, the inbox says of a marked week: %s", async (_, isOther, change) => {
      await mark();
      await change();
      const row = (await coach.reviews.inbox()).find((one) => one.clientId === clientId)!;
      // The week before was sent and not marked, so the row leaves this one out if it is done.
      const listed = [row.week, ...row.older].find((one) => one?.weekStart === WEEK);
      expect(listed?.status ?? "reviewed").toBe(isOther ? "changed" : "reviewed");
      expect((await seen()).review.changedSince).toBe(isOther);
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
      // Before the week ended, and long after it.
      for (const now of ["2026-07-30T10:00:00Z", "2026-09-20T10:00:00Z"]) {
        vi.setSystemTime(new Date(now));
        expect((await seen()).version).toBe(version);
      }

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
      await removeTargets();
      const empty = async (id: string, date: string) => {
        const { week, training, version } = await coach.reviews.week({ clientId: id, date });
        const { days, checkin, targets } = week;
        expect({ days, checkin, targets, workouts: training.workouts }).toEqual({
          days: [],
          checkin: null,
          targets: null,
          workouts: [],
        });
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
        // What only the client reads, such as when they sent it, is not the coach's.
        const own = ClientWeekOutput.parse(
          await mine.week({ date: weekStart, today: "2026-08-04" })
        );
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

    it("has no review while only others have one, with a date and without", async () => {
      await db.insert(weeklyReviews).values(
        (["ended", "sibling", "other"] as const).map((name) => ({
          relationshipId: relationship[name],
          weekStart: CURRENT,
          draft: "Invented",
          updatedAt: past,
        }))
      );
      for (const date of [CURRENT, null]) {
        expect((await seen(date)).review).toMatchObject({ state: "none", text: "" });
      }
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

    it("brings what the client reads about the week before, and not a draft of it", async () => {
      expect((await seen()).lastFeedback).toBeNull();
      await draft("Rascunho", "", BEFORE);
      expect((await seen()).lastFeedback).toBeNull();
      await mark("Mais passos", "Rascunho", BEFORE);
      await draft("Outro rascunho", "Mais passos", BEFORE);
      expect((await seen()).lastFeedback).toBe("Mais passos");
      // They still read it while that week is open again.
      await reopen(BEFORE);
      expect((await seen()).lastFeedback).toBe("Mais passos");
      expect((await seen(BEFORE)).lastFeedback).toBeNull();
      // After a later start that week is hidden, and its feedback too.
      await at(TUESDAY, { startDate: WEEK });
      expect((await seen()).lastFeedback).toBeNull();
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

  describe("what a coach writes", () => {
    it("is a draft until the week is marked, and one more after it was opened again", async () => {
      const others = (await stored()).filter((row) => row.relationshipId !== relationship.active);
      await draft("Rascunho");
      expect(await mineOf()).toMatchObject([
        { weekStart: WEEK, draft: "Rascunho", feedback: null, reviewedAt: null },
      ]);
      // The text that was sent is published, and not the one that was saved.
      await mark("Final", "Rascunho");
      const now = new Date(TUESDAY);
      const { version } = await seen();
      const [published] = await mineOf();
      expect(published).toMatchObject({
        draft: null,
        feedback: "Final",
        reviewedAt: now,
        reopenedAt: null,
        reviewedVersion: version,
        updatedAt: now,
      });

      const later = new Date("2026-08-05T10:00:00Z");
      vi.setSystemTime(later);
      await reopen();
      expect(await mineOf()).toEqual([{ ...published, reopenedAt: later, updatedAt: later }]);
      await draft("Melhor", "Final");
      expect(await mineOf()).toEqual([
        { ...published, reopenedAt: later, updatedAt: later, draft: "Melhor" },
      ]);
      expect((await seen()).review).toEqual({
        state: "reopened",
        text: "Melhor",
        published: "Final",
        reviewedAt: now,
        changedSince: false,
      });
      await mark("Melhor", "Melhor");
      expect(await mineOf()).toMatchObject([
        { draft: null, feedback: "Melhor", reviewedAt: later, reopenedAt: null },
      ]);
      expect((await stored()).filter((row) => row.relationshipId !== relationship.active)).toEqual(
        others
      );
    });

    it("does not replace what another device saved, and may be sent twice", async () => {
      await draft("Laptop");
      const saved = await stored();
      vi.setSystemTime(new Date("2026-08-05T10:00:00Z"));
      expect(await refusal(draft("Laptop"))).toBe("accepted");
      expect(await refusal(draft("Phone"))).toBe("REVIEW_CHANGED");
      expect(await refusal(mark("Phone"))).toBe("REVIEW_CHANGED");
      expect(await stored()).toEqual(saved);
      expect(await refusal(draft("Phone", "Laptop"))).toBe("accepted");
      // The answer to the first try was lost.
      await mark("Phone", "Phone");
      expect(await refusal(mark("Phone", "Laptop"))).toBe("accepted");
      expect(await mineOf()).toMatchObject([{ draft: null, feedback: "Phone" }]);
    });

    it("can be cleared again, and a week can be marked without any", async () => {
      await draft("Rascunho");
      await draft("", "Rascunho");
      expect((await seen()).review).toMatchObject({ state: "none", text: "" });
      await mark("");
      expect((await seen()).review).toMatchObject({ state: "reviewed", published: null });
      await mark("Texto", "");
      await draft("", "Texto");
      expect((await seen()).review).toMatchObject({ text: "", published: "Texto" });
      // Back to what the client reads is no draft.
      await draft("Texto", "");
      expect(await mineOf()).toMatchObject([{ draft: null, feedback: "Texto" }]);
    });

    it("is one text of a limited length, and the refusal does not repeat it", async () => {
      const { version } = await seen();
      const logged = vi.spyOn(console, "error").mockImplementation(() => {});
      const before = await stored();
      const secret = "Invented secret";
      for (const text of [secret.repeat(400), `${secret}\0`]) {
        const answers = await Promise.all(
          [
            draft(text),
            draft("x", text),
            coach.reviews.mark({ clientId, weekStart: WEEK, was: "", text, version }),
          ].map(refusal)
        );
        expect(answers).not.toContain("accepted");
        expect(answers.join()).not.toContain(secret);
      }
      expect(logged).not.toHaveBeenCalled();
      expect(await stored()).toEqual(before);
      await draft(`  ${"é".repeat(5000)}\n`);
      expect((await seen()).review.text).toBe("é".repeat(5000));
    });

    it("waits a limited time for a lock, and then nothing is saved", async () => {
      await mark();
      const { version } = await seen();
      const before = await stored();
      const other = await pool.connect();
      try {
        await other.query("begin");
        await other.query("select 1 from coaching_relationships where id = $1 for update", [
          relationship.active,
        ]);
        const answers = [
          draft("x", "Boa semana"),
          coach.reviews.mark({ clientId, weekStart: WEEK, was: "Boa semana", text: "x", version }),
          reopen(),
        ].map((answer) =>
          answer.then(
            () => null,
            ({ message, code }) => ({ message, code })
          )
        );
        const busy = { message: "WRITE_BUSY", code: "SERVICE_UNAVAILABLE" };
        expect(await Promise.all(answers)).toEqual([busy, busy, busy]);
      } finally {
        other.release(true);
      }
      expect(await stored()).toEqual(before);
    });
  });

  describe("a mark", () => {
    it("is refused if something moved since the coach looked, and not for less", async () => {
      const { version } = await seen();
      const again = () =>
        refusal(coach.reviews.mark({ clientId, weekStart: WEEK, was: "", text: "Boa", version }));
      const before = await stored();
      await changeDay("2026-08-02", { steps: 1 });
      expect(await again()).toBe("WEEK_CHANGED");
      expect(await stored()).toEqual(before);
      await changeDay("2026-08-02", { steps: 9000, updatedAt: new Date() });
      expect(await again()).toBe("accepted");
    });

    it("takes the version of no other week, client or release", async () => {
      await at(TUESDAY, {}, "sibling");
      await removeTargets();
      const versions = [
        (await seen("2026-07-13")).version,
        (await coach.reviews.week({ clientId: person.sibling, date: START })).version,
        (await seen(START)).version.replace(/^\d+-/, "0-"),
        "",
      ];
      for (const version of versions) {
        const answer = coach.reviews.mark({ clientId, weekStart: START, was: "", text: "", version });
        expect(await refusal(answer)).toBe("WEEK_CHANGED");
      }
    });

    // The queries of a read take several connections, so a save can land between two.
    it("is refused after a read that saw half of a save", async () => {
      const query = pool.query.bind(pool) as (...args: unknown[]) => Promise<unknown>;
      const saved = Promise.withResolvers<void>();
      const spy = vi.spyOn(pool, "query").mockImplementation((async (...args: unknown[]) => {
        const { text } = args[0] as { text: string };
        if (text.includes('from "daily_checkins"')) {
          const days = await query(...args);
          await db.transaction(async (tx) => {
            const isWeek = eq(weeklyCheckins.relationshipId, relationship.active);
            await tx.update(weeklyCheckins).set({ stress: 9 }).where(isWeek);
            await tx.update(dailyCheckins).set({ steps: 1 }).where(eq(dailyCheckins.userId, clientId));
          });
          saved.resolve();
          return days;
        }
        if (text.includes('from "weekly_checkins"')) await saved.promise;
        return query(...args);
      }) as never);
      const { version, week } = await seen();
      spy.mockRestore();
      expect(week.checkin?.stress).toBe(9);
      expect(week.days.map(({ steps }) => steps)).toEqual([8000, 9000]);
      const torn = coach.reviews.mark({ clientId, weekStart: WEEK, was: "", text: "", version });
      expect(await refusal(torn)).toBe("WEEK_CHANGED");
      expect(await refusal(mark())).toBe("accepted");
    });

    it("sends one query at a time on its connection", async () => {
      const { version } = await seen();
      const query = Client.prototype.query as (...args: unknown[]) => unknown;
      const waiting = new Map<Client, number>();
      const counts: number[] = [];
      vi.spyOn(Client.prototype, "query").mockImplementation(function (
        this: Client,
        ...args: unknown[]
      ) {
        const answer = query.apply(this, args);
        // Only a transaction asks for a promise. The pool passes a callback.
        if (answer instanceof Promise) {
          const change = (by: number) => {
            waiting.set(this, (waiting.get(this) ?? 0) + by);
            return waiting.get(this)!;
          };
          counts.push(change(1));
          const done = () => void change(-1);
          answer.then(done, done);
        }
        return answer;
      } as never);
      await coach.reviews.mark({ clientId, weekStart: WEEK, was: "", text: "", version });
      expect(counts.length).toBeGreaterThan(8);
      expect(Math.max(...counts)).toBe(1);
    });

    // [zone, the first day of the week, the last instant of its last day, the next one]
    it.each([
      ["Europe/Lisbon", "2026-07-27", "2026-08-02T22:59:59Z", "2026-08-02T23:00:00Z"],
      // Clocks go back on Sunday 25 October, and forward on Sunday 28 March.
      ["Europe/Lisbon", "2026-10-19", "2026-10-25T23:59:59Z", "2026-10-26T00:00:00Z"],
      ["Europe/Lisbon", "2027-03-22", "2027-03-28T22:59:59Z", "2027-03-28T23:00:00Z"],
      ["Pacific/Auckland", "2026-07-27", "2026-08-02T11:59:59Z", "2026-08-02T12:00:00Z"],
      ["Pacific/Honolulu", "2026-07-27", "2026-08-03T09:59:59Z", "2026-08-03T10:00:00Z"],
    ])("in %s, of the week of %s, needs its last day to be over", async (...[timeZone, weekStart, before, after]) => {
      await at(before, { timeZone });
      expect((await seen(weekStart)).week.ended).toBe(false);
      expect(await seen(null)).toMatchObject({ current: weekStart, week: { weekStart } });
      expect(await refusal(mark("x", "", weekStart))).toBe("WEEK_NOT_ENDED");
      // A coach can already write.
      expect(await refusal(draft("x", "", weekStart))).toBe("accepted");
      vi.setSystemTime(new Date(after));
      expect((await seen(weekStart)).week.ended).toBe(true);
      const current = addDays(weekStart, 7);
      expect(await seen(null)).toMatchObject({ current, week: { weekStart: current } });
      expect(await refusal(mark("x", "x", weekStart))).toBe("accepted");
    });
  });

  it("no review is written for a week outside the coaching, or for no whole week", async () => {
    await mark();
    const { version } = await seen();
    const before = await stored();
    const refused = async (weekStart: string) => {
      const answers = [
        coach.reviews.mark({ clientId, weekStart, was: "", text: "x", version }),
        draft("x", "", weekStart),
        reopen(weekStart),
      ];
      expect({ weekStart, answers: await Promise.all(answers.map(refusal)) }).toEqual({
        weekStart,
        answers: Array(3).fill("WEEK_NOT_THEIRS"),
      });
    };
    for (const weekStart of ["2026-06-29", "2026-07-28", "2026-08-10"]) await refused(weekStart);
    // The start moves past the week that was marked. Its last day still shows it.
    await at(TUESDAY, { startDate: "2026-08-02" });
    expect((await seen()).review.state).toBe("reviewed");
    await at(TUESDAY, { startDate: "2026-08-03" });
    await refused(WEEK);
    expect(await refusal(seen())).toBe("WEEK_NOT_THEIRS");
    expect((await seen(CURRENT)).trend).toHaveLength(1);
    expect(await stored()).toEqual(before);
  });

  it("a week that is open stays as it is when it is opened again", async () => {
    await reopen();
    expect(await mineOf()).toEqual([]);
    await draft("Rascunho");
    const drafted = await stored();
    await reopen();
    expect(await stored()).toEqual(drafted);
    await mark("Final", "Rascunho");
    await reopen();
    const opened = await stored();
    vi.setSystemTime(new Date("2026-08-05T10:00:00Z"));
    await reopen();
    expect(await stored()).toEqual(opened);
  });

  it("new targets do not change how the week was judged, before or after the mark", async () => {
    const before = await seen();
    expect(before.week.summary.met.steps).toBe(true);
    const save = (effectiveFrom: string) =>
      refusal(
        coach.clients.setTargets({
          clientId,
          effectiveFrom,
          values: { ...NO_TARGETS, steps: 50_000 },
        })
      );
    expect([await save(CURRENT), await save("2026-08-10")]).toEqual(["accepted", "accepted"]);
    await mark();
    expect(await save(WEEK)).toBe("TARGETS_WEEK_PASSED");
    const after = await seen();
    expect(after.week).toEqual(before.week);
    expect(after.review.changedSince).toBe(false);
  });

  describe("a reviewed week", () => {
    const day = (date: string) => refusal(mine.saveDay({ date, values: { steps: 5 } }));
    const week = (answers: object = SCORES, weekStart = WEEK) =>
      refusal(mine.saveWeek({ weekStart, ...answers }));
    const daysStored = () =>
      db.select().from(dailyCheckins).where(eq(dailyCheckins.userId, clientId));
    const isClosed = async (weekStart = WEEK) =>
      (await mine.week({ date: weekStart, today: "2026-08-04" })).reviewed;

    it("takes no day and no answers of the client until it is opened again", async () => {
      await mark();
      const before = await daysStored();
      // The whole answers, one of them, and one that was never sent.
      const answers = [SCORES, { stress: 9 }, { summary: "Other" }];
      for (const refused of [
        await day(WEEK),
        await day("2026-07-30"),
        await day("2026-08-02"),
        ...(await Promise.all(answers.map((one) => week(one)))),
      ]) {
        expect(refused).toBe("WEEK_REVIEWED");
      }
      expect(await daysStored()).toEqual(before);
      expect(await day(CURRENT)).toBe("accepted");
      expect(await mine.week({ date: WEEK, today: "2026-08-04" })).toMatchObject({
        reviewed: true,
        // Nothing is left to send.
        report: null,
      });

      await reopen();
      expect([await day("2026-08-02"), await week()]).toEqual(["accepted", "accepted"]);
      expect(await mine.week({ date: WEEK, today: "2026-08-04" })).toMatchObject({
        reviewed: false,
        report: { weekStart: WEEK },
      });
    });

    it("needs no answers of the client, and still refuses the first ones", async () => {
      await db
        .delete(weeklyCheckins)
        .where(eq(weeklyCheckins.relationshipId, relationship.active));
      await mark("");
      expect(await week()).toBe("WEEK_REVIEWED");
      expect(await week({ stress: 9 })).toBe("WEEK_REVIEWED");
      await reopen();
      expect(await week({ stress: 9 })).toBe("CHECKIN_WEEK_INCOMPLETE");
      expect(await week()).toBe("accepted");
    });

    it("is not one that only has a draft", async () => {
      await draft("Rascunho");
      expect(await isClosed()).toBe(false);
      expect([await day("2026-08-02"), await week()]).toEqual(["accepted", "accepted"]);
    });

    // On the first day of a week the server still takes the last day of two weeks ago.
    it("does not close the week before it, and the coach learns what moved", async () => {
      vi.setSystemTime(new Date("2026-08-03T09:00:00Z"));
      await mark();
      expect(await isClosed(BEFORE)).toBe(false);
      expect(await day("2026-07-26")).toBe("accepted");
      expect((await seen()).review).toMatchObject({ state: "reviewed", changedSince: true });
    });

    // Nobody could open it again: the coach no longer reaches it.
    it("from before a later start closes nothing", async () => {
      await mark();
      await at(TUESDAY, { startDate: "2026-08-02" });
      expect(await isClosed()).toBe(true);
      expect(await day("2026-08-01")).toBe("WEEK_REVIEWED");
      await at(TUESDAY, { startDate: CURRENT });
      expect(await isClosed()).toBe(false);
      expect(await day("2026-08-01")).toBe("accepted");
    });

    it("closes no day for someone who has no coach any more", async () => {
      // Monday in Lisbon, and still Sunday in the west: the last day of the week.
      const now = "2026-08-03T01:00:00Z";
      await at(now);
      await mark();
      const sunday = { date: "2026-08-02", values: { steps: 1 } };
      expect(await refusal(mine.saveDay(sunday))).toBe("WEEK_REVIEWED");
      // The test world accepted it later than this week.
      vi.setSystemTime("2027-01-01T10:00:00Z");
      await coach.clients.end({ clientId });
      vi.setSystemTime(now);
      expect(await refusal(mine.saveDay(sunday))).toBe("accepted");
    });

    it("of a former coach does not stop the days of a new one, nor of another client", async () => {
      const marked = { reviewedAt: past, reviewedVersion: "1-invented", updatedAt: past };
      await db.insert(weeklyReviews).values(
        (["ended", "sibling", "other"] as const).map((name) => ({
          relationshipId: relationship[name],
          weekStart: WEEK,
          ...marked,
        }))
      );
      expect(await isClosed()).toBe(false);
      expect([await day("2026-08-02"), await week()]).toEqual(["accepted", "accepted"]);
    });
  });

  describe("what the client reads", () => {
    // The other coaches of the test world published something too.
    beforeEach(async () => {
      const others = [relationship.ended, relationship.invited];
      await db.delete(weeklyReviews).where(inArray(weeklyReviews.relationshipId, others));
    });
    const read = async (date: string | null = null) => (await mine.reviews({ date })).reviews;
    const marks = (weeks: string[], more: object = {}, name: RelationshipName = "active") =>
      db.insert(weeklyReviews).values(
        weeks.map((weekStart) => ({
          relationshipId: relationship[name],
          weekStart,
          feedback: `${name} ${weekStart}`,
          reviewedAt: past,
          reviewedVersion: "1-invented",
          updatedAt: past,
          ...more,
        }))
      );

    it("is the feedback of a week that was marked, also while it is open again", async () => {
      await mark("Final");
      const published = {
        weekStart: WEEK,
        feedback: "Final",
        reviewedAt: new Date(TUESDAY),
        coachName: "cf000000-coachActive-display",
        canChange: false,
        isNew: true,
      };
      expect(await read()).toEqual([published]);
      vi.setSystemTime(new Date("2026-08-05T10:00:00Z"));
      await reopen();
      await draft("Melhor", "Final");
      expect(await read()).toEqual([{ ...published, canChange: true }]);
      await mark("Melhor", "Melhor");
      expect(await read()).toEqual([
        { ...published, feedback: "Melhor", reviewedAt: new Date("2026-08-05T10:00:00Z") },
      ]);
      // A week can be reviewed without a word.
      await mark("", "Melhor");
      expect(await read()).toMatchObject([{ weekStart: WEEK, feedback: null }]);
    });

    // Nothing may tell that a coach has begun to write: no value, no refusal, and no
    // query that is sent or answered in another way.
    it("is the same whether there is a draft or not", async () => {
      const everything = async () => {
        const query = pool.query.bind(pool) as (...args: unknown[]) => Promise<{ rowCount: number }>;
        const rows: number[] = [];
        vi.spyOn(pool, "query").mockImplementation((async (...args: unknown[]) => {
          const result = await query(...args);
          rows.push(result.rowCount);
          return result;
        }) as never);
        // Those of a transaction too.
        const spy = vi.spyOn(Client.prototype, "query");
        const client = as("client");
        const answers = [];
        for (const ask of [
          () => mine.reviews({ date: null }),
          () => mine.reviews({ date: WEEK }),
          () => mine.reviews({ date: BEFORE }),
          () => mine.week({ date: WEEK, today: "2026-08-04" }),
          () => mine.week({ date: CURRENT, today: "2026-08-04" }),
          () => mine.saveDay({ date: "2026-08-02", values: { steps: 9000 } }),
          () => mine.saveWeek({ weekStart: WEEK, stress: 3 }),
          () => client.coaching.status(),
          () => client.coaching.profile.get(),
        ]) {
          answers.push(await ask().catch((error: Error) => error.message));
        }
        const sent = spy.mock.calls.map(([first]) => {
          const statement = first as unknown as string | { text: string };
          return typeof statement === "string" ? statement : statement.text;
        });
        vi.restoreAllMocks();
        return { answers, sent, rows };
      };
      await marks([BEFORE]);
      // Both saves happen once before, so that they change nothing more.
      await everything();
      const without = await everything();
      expect(without.sent.length).toBeGreaterThan(without.rows.length);
      expect(without.rows.length).toBeGreaterThan(10);
      await draft("Rascunho");
      await draft("Outro", `active ${BEFORE}`, BEFORE);
      await draft("Agora", "", CURRENT);
      expect(await everything()).toEqual(without);
    });

    it("is up to twelve weeks that hold the date or come before it, the newest first", async () => {
      vi.setSystemTime(new Date("2026-12-01T10:00:00Z"));
      const weeks = Array.from({ length: 14 }, (_, n) => addDays(START, 7 * n));
      await marks(weeks);
      const starts = async (date: string | null) =>
        (await read(date)).map(({ weekStart }) => weekStart);
      const newest = [...weeks].reverse();
      expect(await starts(null)).toEqual(newest.slice(0, 12));
      expect(await starts(addDays(weeks[2], 6))).toEqual(newest.slice(-3));
      expect(await starts(addDays(weeks[2], -1))).toEqual(newest.slice(-2));
      expect(await starts(addDays(START, -1))).toEqual([]);
    });

    it("comes from each coach of theirs, and stays after a later start and after the end", async () => {
      await marks([START, WEEK]);
      await marks([BEFORE], {}, "ended");
      await marks([BEFORE], {}, "sibling");
      const texts = async () => (await read()).map(({ feedback }) => feedback);
      const all = [`active ${WEEK}`, `ended ${BEFORE}`, `active ${START}`];
      expect(await texts()).toEqual(all);
      await at(TUESDAY, { startDate: CURRENT });
      expect(await texts()).toEqual(all);

      // The relationship was accepted now, so it cannot end in the test's August.
      vi.useRealTimers();
      await coach.clients.end({ clientId });
      expect(await texts()).toEqual(all);
      expect(await refusal(seen())).toBe("CLIENT_NOT_FOUND");
      const writes = [mark("x", "x", CURRENT), draft("x"), reopen()];
      expect(await Promise.all(writes.map(refusal))).toEqual(Array(3).fill("CLIENT_NOT_FOUND"));
    });
  });

  // What a write checks can change while it waits. Then it must look again.
  describe("a write that waits for another", () => {
    const REVIEWED = `insert into weekly_reviews
      (relationship_id, week_start, reviewed_at, reviewed_version, updated_at)
      values ('${relationship?.active}', '${WEEK}', now(), '1-invented', now())`;
    const DAY = `update daily_checkins set steps = 1
      where user_id = '${clientId}' and local_date = '2026-08-02'`;
    const DRAFT = `insert into weekly_reviews (relationship_id, week_start, draft, updated_at)
      values ('${relationship?.active}', '${WEEK}', 'Laptop', now())`;

    it.each<[string, string, string, () => Promise<() => Promise<unknown>>]>([
      [
        "a mark, for a day",
        DAY,
        "WEEK_CHANGED",
        async () => {
          const { version } = await seen();
          return () =>
            coach.reviews.mark({ clientId, weekStart: WEEK, was: "", text: "", version });
        },
      ],
      [
        "a mark, for a draft of another device",
        DRAFT,
        "REVIEW_CHANGED",
        async () => {
          const { version } = await seen();
          return () =>
            coach.reviews.mark({ clientId, weekStart: WEEK, was: "", text: "x", version });
        },
      ],
      ["a draft, for one of another device", DRAFT, "REVIEW_CHANGED", async () => () => draft("x")],
      [
        "a day, for a mark",
        REVIEWED,
        "WEEK_REVIEWED",
        async () => () => mine.saveDay({ date: "2026-08-02", values: { steps: 5 } }),
      ],
      [
        "the answers, for a mark",
        REVIEWED,
        "WEEK_REVIEWED",
        async () => () => mine.saveWeek({ weekStart: WEEK, stress: 9 }),
      ],
    ])("is refused: %s", async (_, change, code, prepare) => {
      const write = await prepare();
      const other = await pool.connect();
      try {
        const { rows } = await other.query("select pg_backend_pid() as pid");
        await other.query("begin");
        await other.query("select 1 from coaching_relationships where id = $1 for update", [
          relationship.active,
        ]);
        await other.query(change);
        const answer = refusal(write());
        await untilBlockedBy(pool, rows[0].pid);
        await other.query("commit");
        expect(await answer).toBe(code);
      } finally {
        other.release(true);
      }
    });
  });

  it("every write of a week at the same time ends, and no closed week has other numbers", async () => {
    vi.useRealTimers();
    const weekStart = addDays(currentWeek("active"), -7);
    const answers: Record<string, number> = {};
    const count = async (name: string, answer: Promise<unknown>) => {
      const key = `${name}: ${await refusal(answer)}`;
      answers[key] = (answers[key] ?? 0) + 1;
    };
    /** Another coach invited this client again. It works once the end is committed. */
    const accept = async () => {
      for (;;) {
        const accepted = as("client").coaching.invite.accept({
          token: world.token("invited"),
          consentVersion: CONSENT_VERSION,
          startDate: START_DATE,
          checkinWeekday: checkinWeekday("invited"),
          locale: "pt-PT",
          timeZone: "Europe/Lisbon",
        });
        if ((await refusal(accepted)) !== "HAS_COACH") return accepted;
      }
    };
    let closed = 0;
    // On, until a mark has won at least once.
    for (let round = 0; round < ROUNDS || closed === 0; round++) {
      await world.seed();
      const { version } = await seen(weekStart);
      const ends = round % 3 === 0;
      const actions = [
        () => count("mark", coach.reviews.mark({ clientId, weekStart, was: "", text: "x", version })),
        () =>
          count("day", mine.saveDay({ date: addDays(weekStart, 6), values: { steps: round } })),
        () => count("week", mine.saveWeek({ weekStart, ...SCORES, stress: 1 + (round % 9) })),
        () => count("draft", draft("y", "", weekStart)),
        () =>
          count(
            "targets",
            coach.clients.setTargets({
              clientId,
              effectiveFrom: currentWeek("active"),
              values: { ...NO_TARGETS, steps: round },
            })
          ),
        () => count("read", seen(weekStart)),
        () => count("own", mine.week({ date: weekStart, today: currentWeek("active") })),
        ...(round % 3 === 1 ? [() => count("reopen", reopen(weekStart))] : []),
        ...(ends ? [() => count("end", coach.clients.end({ clientId }))] : []),
        ...(ends ? [() => count("accept", accept())] : []),
      ];
      // Another one goes first in each round.
      const from = round % actions.length;
      await Promise.all(
        [...actions.slice(from), ...actions.slice(0, from)].map((action) => action())
      );
      if (ends) continue;
      const { review } = await seen(weekStart);
      if (review.state !== "reviewed") continue;
      closed++;
      expect(review.changedSince).toBe(false);
    }
    const known = Object.entries({
      mark: ["accepted", "WEEK_CHANGED", "REVIEW_CHANGED", "CLIENT_NOT_FOUND"],
      // After the end only today is open to the client, and this day is in last week.
      day: ["accepted", "WEEK_REVIEWED", "CHECKIN_DAY_NOT_OPEN"],
      // The new coach has other Coaching weeks.
      week: ["accepted", "WEEK_REVIEWED", "RELATIONSHIP_NOT_FOUND", "CHECKIN_WEEK_NOT_OPEN"],
      draft: ["accepted", "REVIEW_CHANGED", "CLIENT_NOT_FOUND"],
      targets: ["accepted", "CLIENT_NOT_FOUND"],
      read: ["accepted", "CLIENT_NOT_FOUND"],
      own: ["accepted", "RELATIONSHIP_NOT_FOUND"],
      reopen: ["accepted"],
      end: ["accepted"],
      accept: ["accepted"],
    }).flatMap(([name, all]) => all.map((answer) => `${name}: ${answer}`));
    expect(Object.keys(answers).filter((answer) => !known.includes(answer))).toEqual([]);
  });
});
