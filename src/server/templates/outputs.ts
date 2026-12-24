import { z } from "zod";

// What an answer says about a template, to its athlete and to their coach. Neither
// learns whose exercise it is or in which relationship the template was written.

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
  exercise: z
    .object({
      id: z.string(),
      name: z.string(),
      muscleGroup: z.string(),
      equipment: z.string().nullable(),
      isCustom: z.boolean().nullable(),
    })
    .nullable(),
});
