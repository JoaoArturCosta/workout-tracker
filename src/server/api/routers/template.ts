import { Effect } from "effect";
import { z } from "zod";

import { CreateWorkoutTemplateSchema, OpenedAtSchema, TEMPLATE_NAME_MAX } from "@/lib/schemas";
import { createTRPCRouter, protectedProcedure } from "@/server/api/trpc";
import { writeAsClient } from "@/server/coaching/access";
import { Db } from "@/server/effect/db";
import { runProcedure } from "@/server/effect/trpc";
import { FullTemplateOutput, TemplateOutput } from "@/server/templates/outputs";
import {
  getTemplate,
  getTemplateForDay,
  listTemplates,
} from "@/server/templates/queries";
import {
  archiveTemplate,
  createTemplate,
  duplicateTemplate,
  orNotFound,
  restoreTemplate,
  updateTemplate,
} from "@/server/templates/service";

const TemplateInputSchema = CreateWorkoutTemplateSchema.omit({
  userId: true,
});

export const templateRouter = createTRPCRouter({
  getAll: protectedProcedure
    .input(
      z
        .object({ includeArchived: z.boolean().default(false) })
        .optional()
    )
    .output(z.array(FullTemplateOutput))
    .query(({ input, ctx }) => {
      const scope = {
        userId: ctx.session.user.id,
        includeArchived: input?.includeArchived ?? false,
      };
      return runProcedure(
        ctx.runtime,
        Db.use((db) => db.run((q) => listTemplates(q, scope)))
      );
    }),

  getByDay: protectedProcedure
    .input(z.object({ dayNumber: z.number().int().min(1).max(7) }))
    .output(FullTemplateOutput.nullable())
    .query(({ input, ctx }) => {
      const scope = { userId: ctx.session.user.id, dayNumber: input.dayNumber };
      return runProcedure(
        ctx.runtime,
        Db.use((db) => db.run((q) => getTemplateForDay(q, scope)))
      );
    }),

  getById: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .output(FullTemplateOutput)
    .query(({ input, ctx }) => {
      const scope = { userId: ctx.session.user.id, id: input.id };
      return runProcedure(
        ctx.runtime,
        Db.use((db) => db.run((q) => getTemplate(q, scope))).pipe(
          Effect.flatMap(orNotFound)
        )
      );
    }),

  create: protectedProcedure
    .input(TemplateInputSchema)
    .output(TemplateOutput)
    .mutation(({ input, ctx }) => {
      const template = writeAsClient(ctx.self, (me) =>
        createTemplate(me, input)
      );
      return runProcedure(
        ctx.runtime,
        Db.use((db) => db.transaction(template))
      );
    }),

  update: protectedProcedure
    .input(
      z.object({
        id: z.string().uuid(),
        // An older build does not send it, and its save still counts.
        updatedAt: OpenedAtSchema.optional(),
        data: TemplateInputSchema.partial(),
      })
    )
    .output(TemplateOutput)
    .mutation(({ input, ctx }) => {
      const template = writeAsClient(ctx.self, (me) =>
        updateTemplate(me, { ...input, updatedAt: input.updatedAt })
      );
      return runProcedure(
        ctx.runtime,
        Db.use((db) => db.transaction(template))
      );
    }),

  archive: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .output(TemplateOutput)
    .mutation(({ input, ctx }) => {
      const template = writeAsClient(ctx.self, (me) =>
        archiveTemplate(me, { id: input.id, updatedAt: undefined })
      );
      return runProcedure(
        ctx.runtime,
        Db.use((db) => db.transaction(template))
      );
    }),

  restore: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .output(TemplateOutput)
    .mutation(({ input, ctx }) => {
      const template = writeAsClient(ctx.self, (me) =>
        restoreTemplate(me, { id: input.id, updatedAt: undefined })
      );
      return runProcedure(
        ctx.runtime,
        Db.use((db) => db.transaction(template))
      );
    }),

  duplicate: protectedProcedure
    .input(
      z.object({
        id: z.string().uuid(),
        newDayNumber: z.number().int().min(1).max(7),
        newName: z.string().trim().min(1).max(TEMPLATE_NAME_MAX),
      })
    )
    .output(TemplateOutput)
    .mutation(({ input, ctx }) => {
      const template = duplicateTemplate({ ...input, userId: ctx.session.user.id });
      return runProcedure(
        ctx.runtime,
        Db.use((db) => db.transaction(template))
      );
    }),
});
