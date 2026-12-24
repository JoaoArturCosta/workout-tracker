import { TRPCError } from "@trpc/server";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";

import {
  CreateTemplateExerciseSchema,
  CreateWorkoutTemplateSchema,
  TEMPLATE_NAME_MAX,
} from "@/lib/schemas";
import { templateExercises, workoutTemplates } from "@/lib/db/schema";
import { createTRPCRouter, protectedProcedure } from "@/server/api/trpc";
import {
  findTemplate,
  getTemplate,
  getTemplateForDay,
  listTemplates,
} from "@/server/templates/queries";

const TemplateInputSchema = CreateWorkoutTemplateSchema.omit({
  userId: true,
});

const occurrenceValues = (
  templateId: string,
  items: z.infer<typeof CreateTemplateExerciseSchema>[]
) =>
  items.map((occurrence, index) => ({
    templateId,
    exerciseId: occurrence.exerciseId,
    orderIndex: occurrence.orderIndex ?? index,
    sets: occurrence.sets,
    mode: occurrence.mode,
    repsMin: occurrence.mode === "Reps" ? occurrence.repsMin : null,
    repsMax: occurrence.mode === "Reps" ? occurrence.repsMax : null,
    targetSeconds:
      occurrence.mode === "Duration" ? occurrence.targetSeconds : null,
    rpeTarget: occurrence.rpeTarget ?? null,
    restTimeSeconds: occurrence.restTimeSeconds ?? 120,
  }));

export const templateRouter = createTRPCRouter({
  getAll: protectedProcedure
    .input(
      z
        .object({ includeArchived: z.boolean().default(false) })
        .optional()
    )
    .query(({ input, ctx }) =>
      listTemplates(ctx.db, {
        userId: ctx.session.user.id,
        includeArchived: input?.includeArchived ?? false,
      })
    ),

  getByDay: protectedProcedure
    .input(z.object({ dayNumber: z.number().int().min(1).max(7) }))
    .query(({ input, ctx }) =>
      getTemplateForDay(ctx.db, {
        userId: ctx.session.user.id,
        dayNumber: input.dayNumber,
      })
    ),

  getById: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .query(async ({ input, ctx }) => {
      const template = await getTemplate(ctx.db, {
        userId: ctx.session.user.id,
        id: input.id,
      });
      if (!template) throw new TRPCError({ code: "NOT_FOUND" });
      return template;
    }),

  create: protectedProcedure
    .input(TemplateInputSchema)
    .mutation(async ({ input, ctx }) =>
      ctx.db.transaction(async (tx) => {
        const [template] = await tx
          .insert(workoutTemplates)
          .values({
            userId: ctx.session.user.id,
            name: input.name,
            dayNumber: input.dayNumber,
          })
          .returning();
        if (input.exercises?.length) {
          await tx
            .insert(templateExercises)
            .values(occurrenceValues(template.id, input.exercises));
        }
        return template;
      })
    ),

  update: protectedProcedure
    .input(
      z.object({
        id: z.string().uuid(),
        data: TemplateInputSchema.partial(),
      })
    )
    .mutation(async ({ input, ctx }) =>
      ctx.db.transaction(async (tx) => {
        const [template] = await tx
          .update(workoutTemplates)
          .set({
            name: input.data.name,
            dayNumber: input.data.dayNumber,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(workoutTemplates.id, input.id),
              eq(workoutTemplates.userId, ctx.session.user.id)
            )
          )
          .returning();
        if (!template) throw new TRPCError({ code: "NOT_FOUND" });

        if (input.data.exercises !== undefined) {
          await tx
            .delete(templateExercises)
            .where(eq(templateExercises.templateId, input.id));
          if (input.data.exercises.length) {
            await tx
              .insert(templateExercises)
              .values(occurrenceValues(input.id, input.data.exercises));
          }
        }
        return template;
      })
    ),

  archive: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(async ({ input, ctx }) => {
      const [template] = await ctx.db
        .update(workoutTemplates)
        .set({ archivedAt: new Date(), updatedAt: new Date() })
        .where(
          and(
            eq(workoutTemplates.id, input.id),
            eq(workoutTemplates.userId, ctx.session.user.id),
            isNull(workoutTemplates.archivedAt)
          )
        )
        .returning();
      if (!template) throw new TRPCError({ code: "NOT_FOUND" });
      return template;
    }),

  restore: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(async ({ input, ctx }) => {
      const [template] = await ctx.db
        .update(workoutTemplates)
        .set({ archivedAt: null, updatedAt: new Date() })
        .where(
          and(
            eq(workoutTemplates.id, input.id),
            eq(workoutTemplates.userId, ctx.session.user.id)
          )
        )
        .returning();
      if (!template) throw new TRPCError({ code: "NOT_FOUND" });
      return template;
    }),

  duplicate: protectedProcedure
    .input(
      z.object({
        id: z.string().uuid(),
        newDayNumber: z.number().int().min(1).max(7),
        newName: z.string().trim().min(1).max(TEMPLATE_NAME_MAX),
      })
    )
    .mutation(async ({ input, ctx }) =>
      ctx.db.transaction(async (tx) => {
        const source = await findTemplate(tx, {
          userId: ctx.session.user.id,
          id: input.id,
        });
        if (!source) throw new TRPCError({ code: "NOT_FOUND" });

        const sourceOccurrences = await tx
          .select()
          .from(templateExercises)
          .where(eq(templateExercises.templateId, source.id));
        const [copy] = await tx
          .insert(workoutTemplates)
          .values({
            userId: ctx.session.user.id,
            name: input.newName,
            dayNumber: input.newDayNumber,
          })
          .returning();
        if (sourceOccurrences.length) {
          await tx.insert(templateExercises).values(
            sourceOccurrences.map((sourceOccurrence) => {
              const { id, templateId, ...occurrence } = sourceOccurrence;
              void id;
              void templateId;
              return { ...occurrence, templateId: copy.id };
            })
          );
        }
        return copy;
      })
    ),
});
