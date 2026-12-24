import { z } from "zod";

import { CHECKIN_DATE_LIMIT, DAY_LIMITS } from "@/lib/coaching/limits";
import { date, number } from "@/lib/coaching/profile";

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

/** `date` is any day of the week to show. `today` is the date on the device. */
export const OwnWeekSchema = z
  .object({ date: CheckinDateSchema, today: CheckinDateSchema })
  .strict();
export type OwnWeekToRead = z.infer<typeof OwnWeekSchema>;
