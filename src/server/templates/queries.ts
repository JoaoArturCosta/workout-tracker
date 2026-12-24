import { and, asc, eq, inArray, isNull } from "drizzle-orm";

import type { Database } from "@/lib/db";
import {
  exercises,
  templateExercises,
  workoutTemplates,
} from "@/lib/db/schema";
import { isCoached } from "@/server/coaching/coached";

// Plain functions, so `Db.run` and `Tx.run` can both call them. Run one query
// at a time: inside a transaction they share one client.

type ReadDatabase = Pick<Database, "select">;

/** What the browser receives. A new column is left out until it is added here. */
export const templateSelection = {
  id: workoutTemplates.id,
  name: workoutTemplates.name,
  dayNumber: workoutTemplates.dayNumber,
  archivedAt: workoutTemplates.archivedAt,
  userId: workoutTemplates.userId,
  createdAt: workoutTemplates.createdAt,
  updatedAt: workoutTemplates.updatedAt,
  /** Their coach wrote it, so the athlete may not change it. */
  coached: isCoached,
};

const templateExerciseSelection = {
  id: templateExercises.id,
  templateId: templateExercises.templateId,
  exerciseId: templateExercises.exerciseId,
  orderIndex: templateExercises.orderIndex,
  sets: templateExercises.sets,
  mode: templateExercises.mode,
  repsMin: templateExercises.repsMin,
  repsMax: templateExercises.repsMax,
  targetSeconds: templateExercises.targetSeconds,
  rpeTarget: templateExercises.rpeTarget,
  restTimeSeconds: templateExercises.restTimeSeconds,
  exercise: {
    id: exercises.id,
    name: exercises.name,
    muscleGroup: exercises.muscleGroup,
    equipment: exercises.equipment,
    isCustom: exercises.isCustom,
    userId: exercises.userId,
    createdAt: exercises.createdAt,
  },
};

export type Template = Pick<
  typeof workoutTemplates.$inferSelect,
  Exclude<keyof typeof templateSelection, "coached">
> & { coached: boolean };

/** Two templates may share a day, so the rest makes the order the same every time. */
const byDay = [
  asc(workoutTemplates.dayNumber),
  asc(workoutTemplates.createdAt),
  asc(workoutTemplates.id),
];

const withExercises = async (db: ReadDatabase, templates: Template[]) => {
  if (templates.length === 0) return [];
  const rows = await db
    .select(templateExerciseSelection)
    .from(templateExercises)
    .leftJoin(exercises, eq(templateExercises.exerciseId, exercises.id))
    .where(
      inArray(
        templateExercises.templateId,
        templates.map(({ id }) => id)
      )
    )
    .orderBy(asc(templateExercises.orderIndex), asc(templateExercises.id));
  return templates.map((template) => ({
    ...template,
    template_exercises: rows.filter((row) => row.templateId === template.id),
  }));
};

export type TemplateWithExercises = Awaited<
  ReturnType<typeof withExercises>
>[number];

/** The athlete's templates by day, each with its exercises in order. */
export const listTemplates = async (
  db: ReadDatabase,
  { userId, includeArchived }: { userId: string; includeArchived: boolean }
): Promise<TemplateWithExercises[]> =>
  withExercises(
    db,
    await db
      .select(templateSelection)
      .from(workoutTemplates)
      .where(
        and(
          eq(workoutTemplates.userId, userId),
          includeArchived ? undefined : isNull(workoutTemplates.archivedAt)
        )
      )
      .orderBy(...byDay)
  );

/** The athlete's own template without its exercises, also an archived one. */
export const findTemplate = async (
  db: ReadDatabase,
  { userId, id }: { userId: string; id: string }
): Promise<Template | null> => {
  const [template] = await db
    .select(templateSelection)
    .from(workoutTemplates)
    .where(and(eq(workoutTemplates.id, id), eq(workoutTemplates.userId, userId)))
    .limit(1);
  return template ?? null;
};

/** The athlete's own template with its exercises, also an archived one. */
export const getTemplate = async (
  db: ReadDatabase,
  scope: { userId: string; id: string }
): Promise<TemplateWithExercises | null> => {
  const template = await findTemplate(db, scope);
  if (!template) return null;
  const [full] = await withExercises(db, [template]);
  return full;
};

/** The template of a day of the week that is not archived. */
export const getTemplateForDay = async (
  db: ReadDatabase,
  { userId, dayNumber }: { userId: string; dayNumber: number }
): Promise<TemplateWithExercises | null> => {
  const [template] = await db
    .select(templateSelection)
    .from(workoutTemplates)
    .where(
      and(
        eq(workoutTemplates.userId, userId),
        eq(workoutTemplates.dayNumber, dayNumber),
        isNull(workoutTemplates.archivedAt)
      )
    )
    .orderBy(...byDay)
    .limit(1);
  if (!template) return null;
  const [full] = await withExercises(db, [template]);
  return full;
};
