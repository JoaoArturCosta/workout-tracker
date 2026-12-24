// What a client profile, a coach's notes and Daily targets may hold. The input
// schemas and the checks of the tables are both built from this, so Postgres never
// refuses what an input accepted: its log would then print the whole row.

/** `decimals`: how many the column keeps. Both ends are allowed. */
export interface NumberLimit {
  readonly min: number;
  readonly max: number;
  readonly decimals: number;
}
export interface DateLimit {
  readonly min: string;
  readonly max: string;
}
/** Not checked by the table. */
export interface TextLimit {
  readonly maxLength: number;
}
export type Limit = NumberLimit | DateLimit | TextLimit;

const whole = (min: number, max: number): NumberLimit => ({ min, max, decimals: 0 });
const DATE: DateLimit = { min: "2000-01-01", max: "2100-12-31" };
const TEXT: TextLimit = { maxLength: 1000 };

/** What the client writes about themself. */
export const INTAKE_LIMITS = {
  birthYear: whole(1900, 2100),
  heightCm: { min: 100, max: 250, decimals: 1 },
  goal: TEXT,
  targetWeightKg: { min: 20, max: 400, decimals: 2 },
  targetDate: DATE,
  activityLevel: TEXT,
  allergies: TEXT,
  dislikedFoods: TEXT,
  foodRestrictions: TEXT,
  medication: TEXT,
} as const satisfies Record<string, Limit>;

/** What only the coach reads. */
export const NOTES_LIMITS = {
  planLabel: { maxLength: 80 },
  nextPaymentDate: DATE,
  notes: { maxLength: 5000 },
} as const satisfies Record<string, Limit>;

export const EFFECTIVE_FROM_LIMIT = DATE;
export const TARGET_LIMITS = {
  steps: whole(0, 100_000),
  caloriesKcal: whole(0, 20_000),
  proteinG: whole(0, 2000),
  carbsG: whole(0, 2000),
  fatG: whole(0, 2000),
  sleepHours: { min: 0, max: 24, decimals: 1 },
  cardioMinutesWeek: whole(0, 10_080),
  workoutsWeek: whole(0, 21),
  waterL: { min: 0, max: 20, decimals: 1 },
} as const satisfies Record<string, NumberLimit>;
