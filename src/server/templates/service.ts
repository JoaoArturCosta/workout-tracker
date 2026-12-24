import { and, asc, eq } from "drizzle-orm";
import { DateTime, Effect } from "effect";

import { templateExercises, workoutTemplates } from "@/lib/db/schema";
import type { CreateTemplateExercise, CreateWorkoutTemplate } from "@/lib/schemas";
import { isCoached } from "@/server/coaching/coached";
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
}) {}

type TemplateInput = Omit<CreateWorkoutTemplate, "userId">;
type TemplateScope = { userId: string; id: string };

/**
 * The athlete, or their coach. Only `writeAsClient` and `writeAsCoach` make one, so
 * every write has checked who may do it, and that stays true until the commit.
 */
export type TemplateEditor = LockedAthlete | LockedSubject;

const refuse = (code: Exclude<TemplateError["code"], "TEMPLATE_NOT_FOUND">) =>
  Effect.fail(new TemplateError({ code, message: code }));

export const orNotFound = <A>(template: A | null | undefined) =>
  template
    ? Effect.succeed(template)
    : Effect.fail(
        new TemplateError({ code: "TEMPLATE_NOT_FOUND", message: "NOT_FOUND" })
      );

const isOwn = ({ userId, id }: TemplateScope) =>
  and(eq(workoutTemplates.id, id), eq(workoutTemplates.userId, userId));

/** Locks a template that this editor may change. */
const lockEditable = (editor: TemplateEditor, id: string) =>
  Effect.gen(function* () {
    const tx = yield* Tx;
    const [row] = yield* tx.run((q) =>
      q
        .select({
          archivedAt: workoutTemplates.archivedAt,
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

const addExercises = (templateId: string, items: CreateTemplateExercise[]) =>
  Effect.gen(function* () {
    if (items.length === 0) return;
    const tx = yield* Tx;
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
  { name, dayNumber, exercises = [] }: TemplateInput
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
    yield* addExercises(template.id, exercises);
    return template;
  });

/** Fields left out of `data` keep their value. `exercises` replaces them all. */
export const updateTemplate = (
  editor: TemplateEditor,
  {
    id,
    data: { name, dayNumber, exercises },
  }: { id: string; data: Partial<TemplateInput> }
) =>
  Effect.gen(function* () {
    const tx = yield* Tx;
    yield* lockEditable(editor, id);
    if (exercises) {
      yield* tx.run((q) =>
        q.delete(templateExercises).where(eq(templateExercises.templateId, id))
      );
      yield* addExercises(id, exercises);
    }
    return yield* change(id, { name, dayNumber, updatedAt: yield* DateTime.nowAsDate });
  });

/** An archived template counts as not found. */
export const archiveTemplate = (editor: TemplateEditor, id: string) =>
  Effect.gen(function* () {
    const { archivedAt } = yield* lockEditable(editor, id);
    yield* orNotFound(archivedAt === null);
    const now = yield* DateTime.nowAsDate;
    return yield* change(id, { archivedAt: now, updatedAt: now });
  });

export const restoreTemplate = (editor: TemplateEditor, id: string) =>
  Effect.gen(function* () {
    yield* lockEditable(editor, id);
    return yield* change(id, { archivedAt: null, updatedAt: yield* DateTime.nowAsDate });
  });

/** The copy is active and the athlete's own, whoever wrote the source. */
export const duplicateTemplate = ({
  newName,
  newDayNumber,
  ...scope
}: TemplateScope & { newName: string; newDayNumber: number }) =>
  Effect.gen(function* () {
    const tx = yield* Tx;
    // Waits for a save, so the copy never has half of one.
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
