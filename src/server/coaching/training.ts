import { and, asc, desc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import type { z } from "zod";

import { addDays, localDateIn, weekIndexOf, weekStartOf } from "@/lib/coaching/weeks";
import type { Database } from "@/lib/db";
import { sessionExercises, sessionSets, workoutSessions } from "@/lib/db/schema";
import type { Subject } from "./access";
import type { TrainingLogOutput } from "./outputs";
import { sinceInstant } from "./since";

type ReadDatabase = Pick<Database, "select">;
type TrainingLog = z.infer<typeof TrainingLogOutput>;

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
  { athleteId, since, timeZone, checkinWeekday }: Subject,
  { until, now, weekCount = LOG_WEEKS }: { until: string | null; now: Date; weekCount?: number }
): Promise<TrainingLog> => {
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

  // The first week may have begun before the start date.
  const begin = sinceInstant({ since: from > since ? from : since, timeZone });
  const end = sinceInstant({ since: addDays(lastWeek, 7), timeZone });
  const rows = await db
    .select({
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
        eq(workoutSessions.userId, athleteId),
        inArray(workoutSessions.status, ["Completed", "Partial"]),
        gte(workoutSessions.startTime, begin),
        lt(workoutSessions.startTime, end)
      )
    )
    .orderBy(
      desc(workoutSessions.startTime),
      asc(workoutSessions.id),
      asc(sessionExercises.orderIndex),
      asc(sessionSets.setNumber)
    );

  const workouts = new Map<string, TrainingLog["workouts"][number]>();
  const occurrences = new Map<
    string,
    TrainingLog["workouts"][number]["exercises"][number]
  >();
  for (const { workout, startTime, occurrence, set } of rows) {
    let entry = workouts.get(workout.id);
    if (!entry) {
      const localDate = localDateIn(timeZone, startTime);
      const weekStart = weekStartOf(localDate, checkinWeekday);
      entry = { ...workout, localDate, weekStart, exercises: [] };
      workouts.set(workout.id, entry);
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
  return { weeks, hasEarlier: from > firstWeek, workouts: [...workouts.values()] };
};
