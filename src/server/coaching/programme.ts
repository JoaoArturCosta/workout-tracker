import { and, asc, eq, inArray, isNull, or, sql } from "drizzle-orm";

import type { Database } from "@/lib/db";
import { exercises, templateExercises, workoutTemplates } from "@/lib/db/schema";
import { getTemplate, listTemplates } from "@/server/templates/queries";
import type { Subject } from "./access";

type ReadDatabase = Pick<Database, "select">;

/**
 * Written in this relationship. The current coach may not change what a former one
 * wrote: that is the client's own.
 */
const editableIds = async (db: ReadDatabase, { athleteId, actor }: Subject) => {
  const rows = await db
    .select({ id: workoutTemplates.id })
    .from(workoutTemplates)
    .where(
      and(
        eq(workoutTemplates.userId, athleteId),
        eq(workoutTemplates.coachRelationshipId, actor.relationshipId)
      )
    );
  return new Set(rows.map(({ id }) => id));
};

/** All templates of the client, archived ones too. */
export const listProgramme = async (db: ReadDatabase, subject: Subject) => {
  const editable = await editableIds(db, subject);
  const templates = await listTemplates(db, {
    userId: subject.athleteId,
    includeArchived: true,
  });
  return templates.map((one) => ({ ...one, editable: editable.has(one.id) }));
};

export const getProgrammeTemplate = async (
  db: ReadDatabase,
  subject: Subject,
  id: string
) => {
  const template = await getTemplate(db, { userId: subject.athleteId, id });
  if (!template) return null;
  return { ...template, editable: (await editableIds(db, subject)).has(id) };
};

/**
 * What a coach may put in a template of this client. The list and the save both use
 * it. An exercise that a template of theirs has already stays, whoever made it, so
 * that a template can still be saved after its coach has left.
 */
export const isAvailableTo = ({ athleteId, actor }: Subject) =>
  or(
    // `is_custom` can be null, and a row with an owner is never the library's.
    and(sql`${exercises.isCustom} is not true`, isNull(exercises.userId)),
    inArray(exercises.userId, [athleteId, actor.coachId]),
    sql`exists (
      select 1 from ${templateExercises}
      join ${workoutTemplates} on ${workoutTemplates.id} = ${templateExercises.templateId}
      where ${templateExercises.exerciseId} = ${exercises.id}
        and ${workoutTemplates.userId} = ${athleteId}
    )`
  );

export const listProgrammeExercises = (db: ReadDatabase, subject: Subject) =>
  db
    .select({
      id: exercises.id,
      name: exercises.name,
      muscleGroup: exercises.muscleGroup,
      equipment: exercises.equipment,
      isCustom: exercises.isCustom,
      own: sql<boolean>`${exercises.userId} is not distinct from ${subject.actor.coachId}`,
    })
    .from(exercises)
    .where(isAvailableTo(subject))
    .orderBy(asc(exercises.name), asc(exercises.id));
