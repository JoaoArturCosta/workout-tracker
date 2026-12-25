import { z } from "zod";

import {
  EFFECTIVE_FROM_LIMIT,
  INTAKE_LIMITS,
  NOTES_LIMITS,
  TARGET_LIMITS,
  type DateLimit,
  type NumberLimit,
  type TextLimit,
} from "./limits";

// What the client and the coach may save. Everything the tables would refuse is
// refused here: the log of Postgres would print the whole row. Every object is
// strict, so a field sent to the wrong place is an error and not lost silently.

/** Stored without the spaces around it. A blank text clears the field. */
export const text = ({ maxLength }: TextLimit) =>
  z
    .string()
    .trim()
    .max(maxLength)
    .refine((value) => !value.includes("\0"), "Remove the character that cannot be stored")
    .transform((value) => value || null)
    .nullable();

/** Postgres would round a number with more decimals. */
export const number = ({ min, max, decimals }: NumberLimit) =>
  z
    .number()
    .min(min)
    .max(max)
    .refine(
      (value) => Number(value.toFixed(decimals)) === value,
      `Use at most ${decimals} decimals`
    )
    .nullable();

export const date = ({ min, max }: DateLimit) =>
  z
    .string()
    .date()
    .refine((value) => value >= min && value <= max, `Choose a date from ${min} to ${max}`);

/** A field that is null is cleared. One that is absent keeps its value. */
export const IntakeSchema = z
  .object({
    birthYear: number(INTAKE_LIMITS.birthYear),
    heightCm: number(INTAKE_LIMITS.heightCm),
    goal: text(INTAKE_LIMITS.goal),
    targetWeightKg: number(INTAKE_LIMITS.targetWeightKg),
    targetDate: date(INTAKE_LIMITS.targetDate).nullable(),
    activityLevel: text(INTAKE_LIMITS.activityLevel),
    allergies: text(INTAKE_LIMITS.allergies),
    dislikedFoods: text(INTAKE_LIMITS.dislikedFoods),
    foodRestrictions: text(INTAKE_LIMITS.foodRestrictions),
    medication: text(INTAKE_LIMITS.medication),
  })
  .partial()
  .strict();
export type IntakeChanges = z.infer<typeof IntakeSchema>;

/** As for the intake: null clears a field, and one that is absent keeps its value. */
export const CoachNotesSchema = z
  .object({
    planLabel: text(NOTES_LIMITS.planLabel),
    nextPaymentDate: date(NOTES_LIMITS.nextPaymentDate).nullable(),
    notes: text(NOTES_LIMITS.notes),
  })
  .partial()
  .strict();
export type CoachNotesChanges = z.infer<typeof CoachNotesSchema>;

/** The first day of a Coaching week. */
export const EffectiveFromSchema = date(EFFECTIVE_FROM_LIMIT);

/** Saved whole, so every field is needed. */
export const TargetValuesSchema = z
  .object({
    steps: number(TARGET_LIMITS.steps),
    caloriesKcal: number(TARGET_LIMITS.caloriesKcal),
    proteinG: number(TARGET_LIMITS.proteinG),
    carbsG: number(TARGET_LIMITS.carbsG),
    fatG: number(TARGET_LIMITS.fatG),
    sleepHours: number(TARGET_LIMITS.sleepHours),
    cardioMinutesWeek: number(TARGET_LIMITS.cardioMinutesWeek),
    workoutsWeek: number(TARGET_LIMITS.workoutsWeek),
    waterL: number(TARGET_LIMITS.waterL),
  })
  .strict();
export type TargetValues = z.infer<typeof TargetValuesSchema>;
