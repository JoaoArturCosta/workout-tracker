import { z } from "zod";

import {
  CHECKIN_DATE_LIMIT,
  DAY_LIMITS,
  SCORE_LIMITS,
  WEEKLY_NOTE_LIMIT,
} from "@/lib/coaching/limits";
import { date, number, text } from "@/lib/coaching/profile";
import { OpenedAtSchema } from "@/lib/schemas";

// What a client may send. As for the profile, everything the tables would refuse is
// refused here, and every object is strict.

export const CheckinDateSchema = date(CHECKIN_DATE_LIMIT);

/** A value that is null is cleared. One that is absent stays as it is. */
export const DaySchema = z
  .object({
    weightKg: number(DAY_LIMITS.weightKg),
    caloriesKcal: number(DAY_LIMITS.caloriesKcal),
    proteinG: number(DAY_LIMITS.proteinG),
    carbsG: number(DAY_LIMITS.carbsG),
    fatG: number(DAY_LIMITS.fatG),
    sleepHours: number(DAY_LIMITS.sleepHours),
    steps: number(DAY_LIMITS.steps),
    cardioMinutes: number(DAY_LIMITS.cardioMinutes),
  })
  .partial()
  .strict()
  .refine(
    (values) => Object.values(values).some((value) => value !== undefined),
    "Send at least one value"
  );
export const SaveDaySchema = z.object({ date: CheckinDateSchema, values: DaySchema }).strict();
export type DayToSave = z.infer<typeof SaveDaySchema>;

const score = ({ min, max }: (typeof SCORE_LIMITS)[keyof typeof SCORE_LIMITS]) =>
  z.number().int().min(min).max(max);

const AnswersSchema = z
  .object({
    adherence: score(SCORE_LIMITS.adherence),
    hunger: score(SCORE_LIMITS.hunger),
    sleepQuality: score(SCORE_LIMITS.sleepQuality),
    energy: score(SCORE_LIMITS.energy),
    stress: score(SCORE_LIMITS.stress),
    drive: score(SCORE_LIMITS.drive),
    summary: text(WEEKLY_NOTE_LIMIT),
  })
  .partial();
/**
 * An answer that is absent stays as it is. The first time every score is needed, and
 * only the server knows whether it is the first. A score cannot be cleared.
 */
export const SaveWeekSchema = AnswersSchema.extend({
  weekStart: CheckinDateSchema,
  // What the page had read. Both are absent on a page from before they existed.
  /** The coaching that the answers are for. */
  relationshipId: z.string().uuid().optional(),
  /** Of the check-in for this week. Null: none was sent. */
  updatedAt: OpenedAtSchema.nullable().optional(),
})
  .strict()
  .refine(
    (week) => AnswersSchema.keyof().options.some((name) => week[name] !== undefined),
    "Send at least one answer"
  );
export type WeekToSave = z.infer<typeof SaveWeekSchema>;

export const hasEveryScore = (answers: z.infer<typeof AnswersSchema>) =>
  (Object.keys(SCORE_LIMITS) as (keyof typeof SCORE_LIMITS)[]).every(
    (name) => answers[name] !== undefined
  );

/** `date` is any day of the week to show. `today` is the date on the device. */
export const OwnWeekSchema = z
  .object({ date: CheckinDateSchema, today: CheckinDateSchema })
  .strict();
export type OwnWeekToRead = z.infer<typeof OwnWeekSchema>;

/** Any day of the week to show. Null: the current week where the client is. */
export const ClientWeekSchema = z.object({ date: CheckinDateSchema.nullable() });
