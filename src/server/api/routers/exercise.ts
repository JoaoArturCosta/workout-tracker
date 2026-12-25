import { TRPCError } from "@trpc/server";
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
    .mutation(async ({ input, ctx }) => {
      // First verify the exercise belongs to the user
      const existingExercise = await ctx.db
        .select()
        .from(exercises)
        .where(
          and(
            eq(exercises.id, input.id),
            eq(exercises.userId, ctx.session.user.id),
            eq(exercises.isCustom, true)
          )
        )
        .limit(1);

      if (!existingExercise[0]) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Exercise not found or not owned by user",
        });
      }

      const result = await ctx.db
        .update(exercises)
        .set({
          name: input.data.name,
          muscleGroup: input.data.muscleGroup,
          equipment: input.data.equipment,
        })
        .where(eq(exercises.id, input.id))
        .returning();

      return result[0];
    }),

  // Delete custom exercise (protected)
  delete: protectedProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(async ({ input, ctx }) => {
      // First verify the exercise belongs to the user
      const existingExercise = await ctx.db
        .select()
        .from(exercises)
        .where(
          and(
            eq(exercises.id, input.id),
            eq(exercises.userId, ctx.session.user.id),
            eq(exercises.isCustom, true)
          )
        )
        .limit(1);

      if (!existingExercise[0]) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Exercise not found or not owned by user",
        });
      }

      await ctx.db.delete(exercises).where(eq(exercises.id, input.id));

      return { success: true };
    }),
});
