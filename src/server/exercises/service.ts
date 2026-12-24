import { and, eq, ne } from "drizzle-orm";
import { Effect } from "effect";

import {
  exercises,
  sessionExercises,
  templateExercises,
  workoutSessions,
  workoutTemplates,
} from "@/lib/db/schema";
import type { CreateExercise } from "@/lib/schemas";
import { Tx } from "@/server/effect/db";
import { DomainError } from "@/server/effect/errors";

export class ExerciseError extends DomainError("ExerciseError", {
  EXERCISE_NOT_FOUND: "NOT_FOUND",
  /** A former coach learns from this that someone still uses their exercise. */
  EXERCISE_IN_USE: "CONFLICT",
}) {}

const messages = {
  EXERCISE_NOT_FOUND: "Exercise not found or not owned by user",
  EXERCISE_IN_USE: "A template or a workout uses this exercise",
};
const refuse = (code: ExerciseError["code"]) =>
  Effect.fail(new ExerciseError({ code, message: messages[code] }));

/** The lock also holds back a template or a workout that starts to use it. */
const lockOwn = (userId: string, id: string) =>
  Effect.gen(function* () {
    const tx = yield* Tx;
    const [own] = yield* tx.run((q) =>
      q
        .select()
        .from(exercises)
        .where(
          and(
            eq(exercises.id, id),
            eq(exercises.userId, userId),
            eq(exercises.isCustom, true)
          )
        )
        .for("update")
    );
    return own ?? (yield* refuse("EXERCISE_NOT_FOUND"));
  });

/** Refuses if a template or a workout uses it, of anyone or of anyone but `except`. */
const refuseUsed = (id: string, except?: string) =>
  Effect.gen(function* () {
    const tx = yield* Tx;
    const [template] = yield* tx.run((q) =>
      q
        .select({ id: templateExercises.id })
        .from(templateExercises)
        .innerJoin(workoutTemplates, eq(workoutTemplates.id, templateExercises.templateId))
        .where(
          and(
            eq(templateExercises.exerciseId, id),
            except ? ne(workoutTemplates.userId, except) : undefined
          )
        )
        .limit(1)
    );
    const [workout] = yield* tx.run((q) =>
      q
        .select({ id: sessionExercises.id })
        .from(sessionExercises)
        .innerJoin(workoutSessions, eq(workoutSessions.id, sessionExercises.sessionId))
        .where(
          and(
            eq(sessionExercises.exerciseId, id),
            except ? ne(workoutSessions.userId, except) : undefined
          )
        )
        .limit(1)
    );
    if (template || workout) return yield* refuse("EXERCISE_IN_USE");
  });

/**
 * Its owner can always rename it: a workout keeps the name it started with. What
 * else it says cannot change under another account that uses it.
 */
export const updateExercise = (
  userId: string,
  {
    id,
    data: { name, muscleGroup, equipment },
  }: { id: string; data: Partial<CreateExercise> }
) =>
  Effect.gen(function* () {
    const tx = yield* Tx;
    const now = yield* lockOwn(userId, id);
    const isRename =
      (muscleGroup ?? now.muscleGroup) === now.muscleGroup &&
      (equipment === undefined || equipment === now.equipment);
    if (!isRename) yield* refuseUsed(id, userId);
    const [exercise] = yield* tx.run((q) =>
      q
        .update(exercises)
        .set({ name, muscleGroup, equipment })
        .where(eq(exercises.id, id))
        .returning()
    );
    return exercise;
  });

export const deleteExercise = (userId: string, id: string) =>
  Effect.gen(function* () {
    const tx = yield* Tx;
    yield* lockOwn(userId, id);
    yield* refuseUsed(id);
    yield* tx.run((q) => q.delete(exercises).where(eq(exercises.id, id)));
    return { success: true };
  });
