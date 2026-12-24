import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { addDays, weekIndexOf } from "@/lib/coaching/weeks";
import {
  coachingRelationships,
  exercises,
  sessionExercises,
  sessionSets,
  workoutSessions,
} from "@/lib/db/schema";
import { appRouter } from "@/server/api/root";
import { createTestDatabase } from "@/test/db";
import { createTestContext } from "@/test/server-context";
import { clientIdInput, findCoach, findSubject } from "./access";
import { sinceInstant } from "./since";
import { createWorld, currentWeek, START_DATE } from "./testing/world";
import { getTrainingLog } from "./training";

describe.skipIf(!process.env.TEST_DATABASE_URL)("the training log", () => {
  const { db, pool } = process.env.TEST_DATABASE_URL
    ? createTestDatabase()
    : ({} as ReturnType<typeof createTestDatabase>);
  const world = createWorld(db, "cb000000");
  const { person, relationship, athleteIds } = world;
  const own = athleteIds.client;
  const clientId = person?.client;

  beforeEach(async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await world.seed();
    await world.seedAthletes();
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await world.clean();
    await pool.end();
  });

  type Status = typeof workoutSessions.$inferInsert.status;
  type SetValues = Partial<typeof sessionSets.$inferInsert>;
  /** A workout of the client with one exercise. */
  const train = async (at: string, sets: SetValues[] = [], status: Status = "Completed") => {
    const [{ id }] = await db
      .insert(workoutSessions)
      .values({
        userId: person.client,
        templateId: own.templateId,
        templateName: at,
        startTime: new Date(at),
        status,
      })
      .returning({ id: workoutSessions.id });
    const mode = sets[0]?.mode ?? "Reps";
    const [exercise] = await db
      .insert(sessionExercises)
      .values({
        sessionId: id,
        exerciseId: own.exerciseId,
        exerciseName: "Then",
        orderIndex: 0,
        mode,
        ...(mode === "Reps" ? { repsMin: 5, repsMax: 8 } : { targetSeconds: 60 }),
      })
      .returning({ id: sessionExercises.id });
    if (sets.length > 0) {
      await db.insert(sessionSets).values(
        sets.map((set, index) => ({
          sessionExerciseId: exercise.id,
          setNumber: index + 1,
          status: "Completed" as const,
          completedAt: new Date(at),
          weight: "0",
          reps: 5,
          ...set,
        }))
      );
    }
    return id;
  };

  it("holds what the client did since the start date, and nothing else", async () => {
    await train(new Date().toISOString(), [], "Active");
    await db
      .update(exercises)
      .set({ name: "Renamed since" })
      .where(eq(exercises.id, own.exerciseId));

    const { training } = appRouter.createCaller(
      createTestContext({ db, userId: person.coachActive })
    ).coach;
    const log = await training.log({ clientId, until: null });
    const first = addDays(currentWeek("active"), -7 * (log.weeks.length - 1));
    expect(first <= START_DATE && addDays(first, 6) >= START_DATE).toBe(true);
    expect(log.weeks).toEqual(
      log.weeks.map((_, index) => ({
        weekStart: addDays(currentWeek("active"), -7 * index),
        index: log.weeks.length - index,
      }))
    );
    expect(log.hasEarlier).toBe(false);
    const name = "cb000000-client-workout-shared";
    expect(log.workouts).toEqual([
      {
        id: own.sessionId,
        templateId: own.templateId,
        templateName: name,
        status: "Completed",
        localDate: START_DATE,
        weekStart: first,
        exercises: [
          {
            exerciseId: own.exerciseId,
            // As it was called then.
            name: `${name}-exercise`,
            mode: "Reps",
            sets: [
              {
                setNumber: 1,
                externalLoadKg: expect.closeTo(501.222, 3),
                actualReps: 5,
                actualSeconds: null,
                rpe: null,
              },
            ],
          },
        ],
      },
    ]);
  });

  describe("with a start date long ago", () => {
    const NOW = new Date("2026-11-04T12:00:00Z");
    /** A Wednesday, so the first week starts before it. */
    const START = "2026-06-10";
    const MONDAY = 1;

    beforeEach(async () => {
      await db
        .update(coachingRelationships)
        .set({ startDate: START, checkinWeekday: MONDAY, timeZone: "Europe/Lisbon" })
        .where(eq(coachingRelationships.id, relationship.active));
    });

    const log = async (until: string | null = null, now = NOW) => {
      const coach = await findCoach(db, person.coachActive);
      const subject = coach && (await findSubject(db, coach, clientIdInput.parse(clientId)));
      if (!subject) throw new Error("not a client");
      return getTrainingLog(db, subject, { until, now });
    };
    const named = ({ workouts }: Awaited<ReturnType<typeof log>>) =>
      workouts.map(({ templateName, weekStart }) => [templateName, weekStart]);

    it("lists two workouts of one template in one week, newest first", async () => {
      const early = await train("2026-11-02T10:00:00Z", [{ actualReps: 6 }]);
      const late = await train("2026-11-03T10:00:00Z", [{ actualReps: 7 }], "Partial");
      const { workouts } = await log();
      expect(workouts).toMatchObject([
        { id: late, templateId: own.templateId, status: "Partial", weekStart: "2026-11-02" },
        { id: early, templateId: own.templateId, status: "Completed", weekStart: "2026-11-02" },
      ]);
    });

    it("lists only completed sets, and a workout that has none", async () => {
      const timed = { mode: "Duration" as const, actualSeconds: 45, externalLoadKg: 0, rpe: 9 };
      await train("2026-11-03T10:00:00Z", [
        { ...timed, status: "Skipped", actualSeconds: null, completedAt: null },
        timed,
      ]);
      await train("2026-11-02T10:00:00Z", [{ status: "Pending", completedAt: null }]);
      const { workouts } = await log();
      expect(workouts.map((workout) => workout.exercises)).toEqual([
        [
          {
            exerciseId: own.exerciseId,
            name: "Then",
            mode: "Duration",
            sets: [
              { setNumber: 2, externalLoadKg: 0, actualReps: null, actualSeconds: 45, rpe: 9 },
            ],
          },
        ],
        [],
      ]);
    });

    it("puts a workout in the week of the client's own calendar", async () => {
      // 23:30 on a Sunday and 00:30 on the Check-in day, before and after the clocks
      // go back on 25 October.
      await train("2026-10-18T22:30:00Z");
      await train("2026-10-18T23:30:00Z");
      await train("2026-10-25T23:30:00Z");
      await train("2026-10-26T00:30:00Z");
      expect(named(await log())).toEqual([
        ["2026-10-26T00:30:00Z", "2026-10-26"],
        ["2026-10-25T23:30:00Z", "2026-10-19"],
        ["2026-10-18T23:30:00Z", "2026-10-19"],
        ["2026-10-18T22:30:00Z", "2026-10-12"],
      ]);
    });

    // Kiritimati is 14 hours ahead of UTC, so on Monday at 00:30 it is still Sunday for
    // a server in Lisbon or in UTC. Between those two alone, most mistakes do not show.
    it("begins the week when the client's day begins, not the server's", async () => {
      await db
        .update(coachingRelationships)
        .set({ timeZone: "Pacific/Kiritimati" })
        .where(eq(coachingRelationships.id, relationship.active));
      const sunday = "2026-11-01T09:50:00.000Z";
      const monday = "2026-11-01T10:10:00.000Z";
      await train(sunday);
      await train(monday);
      const { weeks, workouts } = await log(null, new Date("2026-11-01T10:30:00Z"));
      expect(weeks[0]).toEqual({ weekStart: "2026-11-02", index: 22 });
      expect(
        workouts.map(({ templateName, localDate, weekStart }) => [
          templateName,
          localDate,
          weekStart,
        ])
      ).toEqual([
        [monday, "2026-11-02", "2026-11-02"],
        [sunday, "2026-11-01", "2026-10-26"],
      ]);
    });

    it("shows every week once, eight at a time, back to the start date", async () => {
      const start = sinceInstant({ since: START, timeZone: "Europe/Lisbon" }).getTime();
      const at = (time: number) => new Date(time).toISOString();
      // The first and the last moment of every week that has begun.
      const moments = [at(start), "2026-11-04T10:00:00.000Z"];
      for (let week = "2026-06-15"; week <= "2026-11-02"; week = addDays(week, 7)) {
        const monday = sinceInstant({ since: week, timeZone: "Europe/Lisbon" }).getTime();
        moments.push(at(monday - 1), at(monday));
      }
      await train(at(start - 1));
      for (const moment of moments) await train(moment);

      const pages = [await log()];
      while (pages.at(-1)!.hasEarlier) {
        pages.push(await log(addDays(pages.at(-1)!.weeks.at(-1)!.weekStart, -1)));
      }
      expect(pages.map(({ weeks }) => weeks.map(({ index }) => index))).toEqual([
        [22, 21, 20, 19, 18, 17, 16, 15],
        [14, 13, 12, 11, 10, 9, 8, 7],
        [6, 5, 4, 3, 2, 1],
      ]);
      expect(pages.flatMap(named).map(([name]) => name)).toEqual(moments.sort().reverse());
      for (const { weeks, workouts } of pages) {
        const starts = weeks.map(({ weekStart }) => weekStart);
        for (const one of workouts) expect(starts).toContain(one.weekStart);
        for (const { weekStart, index } of weeks) {
          expect(weekIndexOf(weekStart, START, MONDAY)).toBe(index);
        }
      }
    });

    it("says that there are earlier weeks from the dates alone", async () => {
      await train("2026-06-09T10:00:00Z");
      // The last page: something is before the start date, and it does not say so.
      expect(await log("2026-07-20")).toMatchObject({ hasEarlier: false, workouts: [] });
      // Nothing is in the weeks before this page, and it does not say that either.
      expect(await log()).toMatchObject({ hasEarlier: true });
    });

    it("takes any date for `until`", async () => {
      await train("2026-11-03T10:00:00Z");
      expect(await log("2027-05-01")).toEqual(await log());
      const nothing = { weeks: [], hasEarlier: false, workouts: [] };
      for (const until of ["2026-06-07", "0000-01-01"]) expect(await log(until)).toEqual(nothing);
      // Before the start date, but in its week.
      expect((await log("2026-06-08")).weeks).toEqual([{ weekStart: "2026-06-08", index: 1 }]);
      // They accepted before the start date.
      expect(await log(null, new Date("2026-06-01T12:00:00Z"))).toEqual(nothing);
    });
  });
});
