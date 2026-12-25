import { z } from "zod";

import { MuscleGroupEnum } from "@/lib/schemas";

// What an answer says about a template, to its athlete and to their coach. Neither
// learns whose exercise it is or in which relationship the template was written.

const ExerciseOutput = z.object({
  id: z.string(),
  name: z.string(),
  muscleGroup: MuscleGroupEnum,
  equipment: z.string().nullable(),
  isCustom: z.boolean().nullable(),
});

export const TemplateExerciseOutput = z.object({
  id: z.string(),
  exerciseId: z.string(),
  orderIndex: z.number(),
  sets: z.number(),
  mode: z.enum(["Reps", "Duration"]),
  repsMin: z.number().nullable(),
  repsMax: z.number().nullable(),
  targetSeconds: z.number().nullable(),
  rpeTarget: z.number().nullable(),
  restTimeSeconds: z.number().nullable(),
  exercise: ExerciseOutput.nullable(),
});

/** Without its exercises, as a write answers it. */
export const TemplateOutput = z.object({
  id: z.string(),
  userId: z.string(),
  name: z.string(),
  dayNumber: z.number(),
  archivedAt: z.date().nullable(),
  createdAt: z.date(),
  updatedAt: z.date(),
  /** Their coach wrote it, so the athlete may start and copy it, but not change it. */
  coached: z.boolean(),
});

export const FullTemplateOutput = TemplateOutput.extend({
  template_exercises: z.array(
    TemplateExerciseOutput.extend({
      templateId: z.string(),
      exercise: ExerciseOutput.extend({ createdAt: z.date() }).nullable(),
    })
  ),
});
