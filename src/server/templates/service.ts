import { and, asc, eq, inArray } from "drizzle-orm";
import { DateTime, Effect } from "effect";

import { exercises, templateExercises, workoutTemplates } from "@/lib/db/schema";
import type { CreateTemplateExercise, CreateWorkoutTemplate } from "@/lib/schemas";
import { isCoached } from "@/server/coaching/coached";
import { isAvailableTo } from "@/server/coaching/programme";
import type { LockedAthlete, LockedSubject } from "@/server/coaching/access";
import { Tx } from "@/server/effect/db";
import { DomainError } from "@/server/effect/errors";
import { templateSelection } from "./queries";

// Every write needs `Tx`, so its caller opens the transaction, once.

export class TemplateError extends DomainError("TemplateError", {
  TEMPLATE_NOT_FOUND: "NOT_FOUND",
  /** The athlete's coach wrote it. */
  TEMPLATE_COACHED: "CONFLICT",
  /** The athlete wrote it, or a former coach did. */
  TEMPLATE_NOT_COACHED: "CONFLICT",
  /** Someone changed it after this page read it. */
  TEMPLATE_CHANGED: "CONFLICT",
  EXERCISE_REPEATED: "CONFLICT",
  EXERCISE_NOT_AVAILABLE: "NOT_FOUND",
}) {}

type TemplateInput = Omit<CreateWorkoutTemplate, "userId">;
type TemplateScope = { userId: string; id: string };
/**
 * `updatedAt` is that of the template as the page read it. The key is required, so that
 * no caller leaves it out unseen. Only an athlete's change may have none.
 */
type Opened = { id: string; updatedAt: Date | undefined };

/**
 * The athlete, or their coach. Only `writeAsClient` and `writeAsCoach` make one, so
 * every write has checked who may do it, and that stays true until the commit.
 */
export type TemplateEditor = LockedAthlete | LockedSubject;

const messages = {
  TEMPLATE_NOT_FOUND: "NOT_FOUND",
  TEMPLATE_COACHED: "Your coach wrote this template, so only they can change it",
  TEMPLATE_NOT_COACHED: "You did not write this template for this client",
  TEMPLATE_CHANGED: "The template has changed since it was opened",
  EXERCISE_REPEATED: "A template can have an exercise only once in each mode",
  EXERCISE_NOT_AVAILABLE: "An exercise of this template is not available",
};
const refuse = (code: TemplateError["code"]) =>
  Effect.fail(new TemplateError({ code, message: messages[code] }));

export const orNotFound = <A>(template: A | null | undefined) =>
  template ? Effect.succeed(template) : refuse("TEMPLATE_NOT_FOUND");

const isOwn = ({ userId, id }: TemplateScope) =>
  and(eq(workoutTemplates.id, id), eq(workoutTemplates.userId, userId));

/** Locks a template that this editor may change, and has seen as it is. */
const lockEditable = (editor: TemplateEditor, { id, updatedAt }: Opened) =>
  Effect.gen(function* () {
    const tx = yield* Tx;
    const [row] = yield* tx.run((q) =>
      q
        .select({
          archivedAt: workoutTemplates.archivedAt,
          updatedAt: workoutTemplates.updatedAt,
          writtenIn: workoutTemplates.coachRelationshipId,
          coached: isCoached,
        })
        .from(workoutTemplates)
        .where(isOwn({ userId: editor.athleteId, id }))
        .for("no key update")
    );
    const template = yield* orNotFound(row);
    if ("membership" in editor) {
      // Asked here and not of `membership`, which misses a first invite that they
      // accepted since. The lock keeps the answer true for every other relationship.
      if (template.coached) return yield* refuse("TEMPLATE_COACHED");
    } else if (template.writtenIn !== editor.actor.relationshipId) {
      return yield* refuse("TEMPLATE_NOT_COACHED");
    }
    // Both are cut to milliseconds. A default `now()` in the column has more.
    if (updatedAt && updatedAt.getTime() !== template.updatedAt.getTime()) {
      return yield* refuse("TEMPLATE_CHANGED");
    }
    return template;
  });

const change = (id: string, values: Partial<typeof workoutTemplates.$inferInsert>) =>
  Effect.gen(function* () {
    const tx = yield* Tx;
    const [template] = yield* tx.run((q) =>
      q
        .update(workoutTemplates)
        .set(values)
        .where(eq(workoutTemplates.id, id))
        .returning(templateSelection)
    );
    return template;
  });

/**
 * Locks what these rows name, so none can be deleted before the commit. Only a coach
 * is held to what `coach.programme.exercises` offers. An athlete can still name any
 * exercise, as `exercise.getAll` shows them all.
 */
const lockExercises = (editor: TemplateEditor, items: CreateTemplateExercise[]) =>
  Effect.gen(function* () {
    const tx = yield* Tx;
    const ids = new Set(items.map(({ exerciseId }) => exerciseId));
    const found = yield* tx.run((q) =>
      q
        .select({ id: exercises.id })
        .from(exercises)
        .where(
          and(
            inArray(exercises.id, [...ids]),
            "membership" in editor ? undefined : isAvailableTo(editor)
          )
        )
        .orderBy(asc(exercises.id))
        .for("key share")
    );
    if (found.length < ids.size) return yield* refuse("EXERCISE_NOT_AVAILABLE");
  });

const setExercises = (
  editor: TemplateEditor,
  templateId: string,
  items: CreateTemplateExercise[]
) =>
  Effect.gen(function* () {
    const tx = yield* Tx;
    const distinct = new Set(items.map(({ exerciseId, mode }) => `${exerciseId} ${mode}`));
    if (distinct.size < items.length) return yield* refuse("EXERCISE_REPEATED");
    // Before the old rows go. A delete of an exercise locks it first, and then those rows.
    if (items.length > 0) yield* lockExercises(editor, items);
    yield* tx.run((q) =>
      q.delete(templateExercises).where(eq(templateExercises.templateId, templateId))
    );
    if (items.length === 0) return;
    // The positions say only the order. A workout needs them whole and distinct.
    const inOrder = items.toSorted((a, b) => a.orderIndex - b.orderIndex);
    yield* tx.run((q) =>
      q.insert(templateExercises).values(
        inOrder.map((item, orderIndex) => ({
          templateId,
          exerciseId: item.exerciseId,
          orderIndex,
          sets: item.sets,
          mode: item.mode,
          repsMin: item.mode === "Reps" ? item.repsMin : null,
          repsMax: item.mode === "Reps" ? item.repsMax : null,
          targetSeconds: item.mode === "Duration" ? item.targetSeconds : null,
          rpeTarget: item.rpeTarget ?? null,
          restTimeSeconds: item.restTimeSeconds ?? 120,
        }))
      )
    );
  });

export const createTemplate = (
  editor: TemplateEditor,
  { name, dayNumber, exercises: items = [] }: TemplateInput
) =>
  Effect.gen(function* () {
    const tx = yield* Tx;
    const [template] = yield* tx.run((q) =>
      q
        .insert(workoutTemplates)
        .values({
          userId: editor.athleteId,
          coachRelationshipId: "membership" in editor ? null : editor.actor.relationshipId,
          name,
          dayNumber,
        })
        .returning(templateSelection)
    );
    yield* setExercises(editor, template.id, items);
    return template;
  });

/** Fields left out of `data` keep their value. `exercises` replaces them all. */
export const updateTemplate = (
  editor: TemplateEditor,
  {
    data: { name, dayNumber, exercises: items },
    ...opened
  }: Opened & { data: Partial<TemplateInput> }
) =>
  Effect.gen(function* () {
    yield* lockEditable(editor, opened);
    if (items) yield* setExercises(editor, opened.id, items);
    return yield* change(opened.id, { name, dayNumber, updatedAt: yield* DateTime.nowAsDate });
  });

/** An archived template counts as not found. */
export const archiveTemplate = (editor: TemplateEditor, opened: Opened) =>
  Effect.gen(function* () {
    const { archivedAt } = yield* lockEditable(editor, opened);
    yield* orNotFound(archivedAt === null);
    const now = yield* DateTime.nowAsDate;
    return yield* change(opened.id, { archivedAt: now, updatedAt: now });
  });

export const restoreTemplate = (editor: TemplateEditor, opened: Opened) =>
  Effect.gen(function* () {
    yield* lockEditable(editor, opened);
    return yield* change(opened.id, {
      archivedAt: null,
      updatedAt: yield* DateTime.nowAsDate,
    });
  });

/** The copy is active and the athlete's own, whoever wrote the source. */
export const duplicateTemplate = ({
  newName,
  newDayNumber,
  ...scope
}: TemplateScope & { newName: string; newDayNumber: number }) =>
  Effect.gen(function* () {
    const tx = yield* Tx;
    // The copy waits for a save, and the next save for the copy. Without this an exercise
    // could leave the template and be deleted between the read and the insert.
    const [found] = yield* tx.run((q) =>
      q
        .select({ id: workoutTemplates.id })
        .from(workoutTemplates)
        .where(isOwn(scope))
        .for("share")
    );
    const source = yield* orNotFound(found);
    const rows = yield* tx.run((q) =>
      q
        .select()
        .from(templateExercises)
        .where(eq(templateExercises.templateId, source.id))
        .orderBy(asc(templateExercises.orderIndex), asc(templateExercises.id))
    );
    // Named one by one, so a later column of the source is not copied unasked.
    const [copy] = yield* tx.run((q) =>
      q
        .insert(workoutTemplates)
        .values({ userId: scope.userId, name: newName, dayNumber: newDayNumber })
        .returning(templateSelection)
    );
    if (rows.length > 0) {
      yield* tx.run((q) =>
        q
          .insert(templateExercises)
          .values(
            rows.map((row, orderIndex) => ({
              ...row,
              id: undefined,
              templateId: copy.id,
              orderIndex,
            }))
          )
      );
    }
    return copy;
  });
