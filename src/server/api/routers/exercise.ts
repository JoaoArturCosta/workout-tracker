import { z } from "zod";
import { eq, and, ilike, isNull, sql } from "drizzle-orm";
import {
  createTRPCRouter,
  publicProcedure,
  protectedProcedure,
} from "@/server/api/trpc";
import { exercises } from "@/lib/db/schema";
import {
  CreateExerciseSchema,
  ExerciseFilterSchema,
} from "@/lib/schemas";
import { Db } from "@/server/effect/db";
import { runProcedure } from "@/server/effect/trpc";
import { deleteExercise, updateExercise } from "@/server/exercises/service";

export const exerciseRouter = createTRPCRouter({
  // Get all exercises (public - signed out, only the shared library)
  getAll: publicProcedure
    .input(ExerciseFilterSchema)
    .query(async ({ input, ctx }) => {
      // Build where conditions
      const conditions = [];

      if (!ctx.session?.user) {
        // is_custom is nullable, and an unmarked row belongs to the library.
        conditions.push(
          isNull(exercises.userId),
          sql`${exercises.isCustom} is not true`
        );
      }

      if (input.muscleGroup) {
        conditions.push(eq(exercises.muscleGroup, input.muscleGroup));
      }

      if (input.search) {
        conditions.push(ilike(exercises.name, `%${input.search}%`));
      }

      if (input.isCustom !== undefined) {
        conditions.push(eq(exercises.isCustom, input.isCustom));
      }

      // Execute query with optional where conditions
      const result =
        conditions.length > 0
          ? await ctx.db
              .select()
              .from(exercises)
              .where(and(...conditions))
              .orderBy(exercises.name)
          : await ctx.db.select().from(exercises).orderBy(exercises.name);

      return result;
    }),

  // Create custom exercise (protected)
  create: protectedProcedure
    .input(CreateExerciseSchema)
    .mutation(async ({ input, ctx }) => {
      const result = await ctx.db
        .insert(exercises)
        .values({
          name: input.name,
          muscleGroup: input.muscleGroup,
          equipment: input.equipment,
          isCustom: true,
          userId: ctx.session.user.id,
        })
        .returning();

      return result[0];
    }),

  // Update custom exercise (protected)
  update: protectedProcedure
    .input(
      z.object({
        id: z.string().uuid(),
        data: CreateExerciseSchema.partial(),
      })
    )
    .mutation(({ input, ctx }) =>
      runProcedure(
        ctx.runtime,
        Db.use((db) => db.transaction(updateExercise(ctx.session.user.id, input)))
      )
    ),

  // Delete custom exercise (protected)
  delete: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(({ input, ctx }) =>
      runProcedure(
        ctx.runtime,
        Db.use((db) => db.transaction(deleteExercise(ctx.session.user.id, input.id)))
      )
    ),
});
