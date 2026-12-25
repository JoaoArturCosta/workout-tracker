import type { DayField, DayValues } from "@/lib/checkins/summary";
import { DAY_LIMITS } from "@/lib/coaching/limits";

export const DAY_FIELDS = Object.keys(DAY_LIMITS) as DayField[];

/** Whether a day holds something. A zero does, and a day that was cleared does not. */
export const isLogged = (day: DayValues) => DAY_FIELDS.some((field) => day[field] !== null);
