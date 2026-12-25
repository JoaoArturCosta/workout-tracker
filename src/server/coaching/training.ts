import { and, asc, desc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import type { z } from "zod";

import { addDays, localDateIn, weekIndexOf, weekStartOf } from "@/lib/coaching/weeks";
import type { Database } from "@/lib/db";
import { sessionExercises, sessionSets, workoutSessions } from "@/lib/db/schema";
import type { Subject } from "./access";
import { anyOf } from "./any-of";
import type { TrainingLogOutput } from "./outputs";
import { sinceInstant } from "./since";

type ReadDatabase = Pick<Database, "select">;
type TrainingLog = z.infer<typeof TrainingLogOutput>;
type Workout = TrainingLog["workouts"][number];

/** How many Coaching weeks one answer holds, if the caller does not say. */
const LOG_WEEKS = 8;
const NOTHING: TrainingLog = { weeks: [], hasEarlier: false, workouts: [] };

/**
 * What the client trained in the Coaching week that holds `until`, or today's, and in
 * the weeks before it. Newest first, and nothing from before the start date. A coach
 * may not learn that there is something, so `hasEarlier` looks at the dates alone.
 */
export const getTrainingLog = async (
  db: ReadDatabase,
  subject: Subject,
  { until, now, weekCount = LOG_WEEKS }: { until: string | null; now: Date; weekCount?: number }
): Promise<TrainingLog> => {
  const { athleteId, since, timeZone, checkinWeekday } = subject;
  const firstWeek = weekStartOf(since, checkinWeekday);
  const today = localDateIn(timeZone, now);
  const latest = until !== null && until < today ? until : today;
  if (latest < firstWeek) return NOTHING;

  const lastWeek = weekStartOf(latest, checkinWeekday);
  const oldest = addDays(lastWeek, -7 * (weekCount - 1));
  const from = oldest > firstWeek ? oldest : firstWeek;
  const weeks: TrainingLog["weeks"] = [];
  for (let weekStart = lastWeek; weekStart >= from; weekStart = addDays(weekStart, -7)) {
    weeks.push({ weekStart, index: weekIndexOf(weekStart, since, checkinWeekday) });
  }

  const workouts = await listWorkouts(db, [{ subject, from, to: addDays(lastWeek, 6) }]);
  return { weeks, hasEarlier: from > firstWeek, workouts: workouts.get(athleteId) ?? [] };
};

/**
 * What each of these clients trained between two dates of their own calendar, both
 * included, by athlete and the newest first. Nothing is from before their start date,
 * whatever `from` says: a first week may have begun before it.
 */
export const listWorkouts = async (
  db: ReadDatabase,
  spans: { subject: Subject; from: string; to: string }[]
) => {
  const rows = await db
    .select({
      athleteId: workoutSessions.userId,
      workout: {
        id: workoutSessions.id,
        templateId: workoutSessions.templateId,
        templateName: workoutSessions.templateName,
        // The condition below lets no other status through.
        status: sql<"Completed" | "Partial">`${workoutSessions.status}`,
      },
      startTime: workoutSessions.startTime,
      occurrence: {
        id: sessionExercises.id,
        exerciseId: sessionExercises.exerciseId,
        name: sessionExercises.exerciseName,
        mode: sessionExercises.mode,
      },
      set: {
        setNumber: sessionSets.setNumber,
        externalLoadKg: sessionSets.externalLoadKg,
        actualReps: sessionSets.actualReps,
        actualSeconds: sessionSets.actualSeconds,
        rpe: sessionSets.rpe,
      },
    })
    .from(workoutSessions)
    .leftJoin(sessionExercises, eq(sessionExercises.sessionId, workoutSessions.id))
    .leftJoin(
      sessionSets,
      and(
        eq(sessionSets.sessionExerciseId, sessionExercises.id),
        eq(sessionSets.status, "Completed")
      )
    )
    .where(
      and(
        inArray(workoutSessions.status, ["Completed", "Partial"]),
        anyOf(
          spans.map(({ subject: { athleteId, since, timeZone }, from, to }) =>
            and(
              eq(workoutSessions.userId, athleteId),
              gte(
                workoutSessions.startTime,
                sinceInstant({ since: from > since ? from : since, timeZone })
              ),
              lt(workoutSessions.startTime, sinceInstant({ since: addDays(to, 1), timeZone }))
            )
          )
        )
      )
    )
    .orderBy(
      desc(workoutSessions.startTime),
      asc(workoutSessions.id),
      asc(sessionExercises.orderIndex),
      asc(sessionSets.setNumber)
    );

  const subjects = new Map(spans.map(({ subject }) => [subject.athleteId, subject]));
  const byAthlete = new Map(spans.map(({ subject }) => [subject.athleteId, [] as Workout[]]));
  const workouts = new Map<string, Workout>();
  const occurrences = new Map<string, Workout["exercises"][number]>();
  for (const { athleteId, workout, startTime, occurrence, set } of rows) {
    let entry = workouts.get(workout.id);
    if (!entry) {
      const { timeZone, checkinWeekday } = subjects.get(athleteId)!;
      const localDate = localDateIn(timeZone, startTime);
      const weekStart = weekStartOf(localDate, checkinWeekday);
      entry = { ...workout, localDate, weekStart, exercises: [] };
      workouts.set(workout.id, entry);
      byAthlete.get(athleteId)!.push(entry);
    }
    // Without a completed set there is nothing to say about the exercise.
    if (!occurrence || !set) continue;
    const { id, ...about } = occurrence;
    let exercise = occurrences.get(id);
    if (!exercise) {
      exercise = { ...about, sets: [] };
      occurrences.set(id, exercise);
      entry.exercises.push(exercise);
    }
    exercise.sets.push(set);
  }
  return byAthlete;
};
