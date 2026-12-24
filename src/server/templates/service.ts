import { and, eq, isNull } from "drizzle-orm";
import { DateTime, Effect } from "effect";

import { templateExercises, workoutTemplates } from "@/lib/db/schema";
import type { CreateTemplateExercise, CreateWorkoutTemplate } from "@/lib/schemas";
import { Tx } from "@/server/effect/db";
import { DomainError } from "@/server/effect/errors";
import { findTemplate, templateSelection } from "./queries";

// Every write needs `Tx`, so its caller opens the transaction, once.

export class TemplateError extends DomainError("TemplateError", {
  TEMPLATE_NOT_FOUND: "NOT_FOUND",
}) {}

type TemplateInput = Omit<CreateWorkoutTemplate, "userId">;
type TemplateScope = { userId: string; id: string };

export const orNotFound = <A>(template: A | null | undefined) =>
  template
    ? Effect.succeed(template)
    : Effect.fail(
        new TemplateError({ code: "TEMPLATE_NOT_FOUND", message: "NOT_FOUND" })
      );

const isOwn = ({ userId, id }: TemplateScope) =>
  and(eq(workoutTemplates.id, id), eq(workoutTemplates.userId, userId));

const addExercises = (templateId: string, items: CreateTemplateExercise[]) =>
  Effect.gen(function* () {
    if (items.length === 0) return;
    const tx = yield* Tx;
    yield* tx.run((q) =>
      q.insert(templateExercises).values(
        items.map((item, index) => ({
          templateId,
          exerciseId: item.exerciseId,
          orderIndex: item.orderIndex ?? index,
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

export const createTemplate = ({
  userId,
  name,
  dayNumber,
  exercises = [],
}: { userId: string } & TemplateInput) =>
  Effect.gen(function* () {
    const tx = yield* Tx;
    const [template] = yield* tx.run((q) =>
      q
        .insert(workoutTemplates)
        .values({ userId, name, dayNumber })
        .returning(templateSelection)
    );
    yield* addExercises(template.id, exercises);
    return template;
  });

/** Fields left out of `data` keep their value. `exercises` replaces them all. */
export const updateTemplate = ({
  data: { name, dayNumber, exercises },
  ...scope
}: TemplateScope & { data: Partial<TemplateInput> }) =>
  Effect.gen(function* () {
    const tx = yield* Tx;
    const updatedAt = yield* DateTime.nowAsDate;
    const [updated] = yield* tx.run((q) =>
      q
        .update(workoutTemplates)
        .set({ name, dayNumber, updatedAt })
        .where(isOwn(scope))
        .returning(templateSelection)
    );
    const template = yield* orNotFound(updated);
    if (exercises) {
      yield* tx.run((q) =>
        q.delete(templateExercises).where(eq(templateExercises.templateId, template.id))
      );
      yield* addExercises(template.id, exercises);
    }
    return template;
  });

/** An archived template counts as not found. */
export const archiveTemplate = (scope: TemplateScope) =>
  Effect.gen(function* () {
    const tx = yield* Tx;
    const now = yield* DateTime.nowAsDate;
    const [archived] = yield* tx.run((q) =>
      q
        .update(workoutTemplates)
        .set({ archivedAt: now, updatedAt: now })
        .where(and(isOwn(scope), isNull(workoutTemplates.archivedAt)))
        .returning(templateSelection)
    );
    return yield* orNotFound(archived);
  });

export const restoreTemplate = (scope: TemplateScope) =>
  Effect.gen(function* () {
    const tx = yield* Tx;
    const updatedAt = yield* DateTime.nowAsDate;
    const [restored] = yield* tx.run((q) =>
      q
        .update(workoutTemplates)
        .set({ archivedAt: null, updatedAt })
        .where(isOwn(scope))
        .returning(templateSelection)
    );
    return yield* orNotFound(restored);
  });

/** The copy is active, also when the source is archived. */
export const duplicateTemplate = ({
  newName,
  newDayNumber,
  ...scope
}: TemplateScope & { newName: string; newDayNumber: number }) =>
  Effect.gen(function* () {
    const tx = yield* Tx;
    const source = yield* Effect.flatMap(
      tx.run((q) => findTemplate(q, scope)),
      orNotFound
    );
    const rows = yield* tx.run((q) =>
      q.select().from(templateExercises).where(eq(templateExercises.templateId, source.id))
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
          .values(rows.map((row) => ({ ...row, id: undefined, templateId: copy.id })))
      );
    }
    return copy;
  });
