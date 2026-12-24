import { DAY_LIMITS } from "@/lib/coaching/limits";
import type { TargetValues } from "@/lib/coaching/profile";

// The numbers of one Coaching week, as a spreadsheet shows them: an average skips an
// empty day and counts a typed zero, and it is rounded once, at the end. Sums are kept
// in whole hundredths or tenths. JavaScript has no 80.255, and would show 80.25.

export type DayField = keyof typeof DAY_LIMITS;
export type DayValues = { [field in DayField]: number | null };

export interface WeekToSummarize {
  /** The days of this Coaching week that the coach can see. */
  week: readonly DayValues[];
  /** Those of the week before it. */
  before: readonly DayValues[];
  /** How many workouts the client completed, in full or in part, on those days. */
  workouts: number;
  /** The Daily targets in force on the first day of the week. */
  targets: TargetValues | null;
  /** False if the coaching started after that day, so a total lacks some days. */
  isWhole: boolean;
}

const scaleOf = (field: DayField) => 10 ** DAY_LIMITS[field].decimals;

const totalOf = (rows: readonly DayValues[], field: DayField) => {
  const values = rows.map((row) => row[field]).filter((value) => value !== null);
  const scale = scaleOf(field);
  return {
    sum: values.reduce((sum, value) => sum + Math.round(value * scale), 0),
    days: values.length,
  };
};

/** `over / under` as a whole number, with a half away from zero. Never -0. */
const divide = (over: number, under: number) =>
  Math.sign(over) * Math.floor((2 * Math.abs(over) + under) / (2 * under)) || 0;

const averageOf = (rows: readonly DayValues[], field: DayField) => {
  const { sum, days } = totalOf(rows, field);
  return { average: days ? divide(sum, days) / scaleOf(field) : null, days };
};

/** The difference of the two averages before they are rounded. */
const weightChange = (week: readonly DayValues[], before: readonly DayValues[]) => {
  const now = totalOf(week, "weightKg");
  const then = totalOf(before, "weightKg");
  if (!now.days || !then.days) return null;
  const over = now.sum * then.days - then.sum * now.days;
  return divide(over, now.days * then.days) / scaleOf("weightKg");
};

const reaches = (value: number | null, target: number | null | undefined) =>
  value === null || target === null || target === undefined ? null : value >= target;

export function summarizeWeek({ week, before, workouts, targets, isWhole }: WeekToSummarize) {
  const steps = averageOf(week, "steps");
  const cardio = totalOf(week, "cardioMinutes");
  const cardioMinutes = { total: cardio.days ? cardio.sum : null, days: cardio.days };
  return {
    averages: {
      weightKg: averageOf(week, "weightKg"),
      caloriesKcal: averageOf(week, "caloriesKcal"),
      proteinG: averageOf(week, "proteinG"),
      carbsG: averageOf(week, "carbsG"),
      fatG: averageOf(week, "fatG"),
      sleepHours: averageOf(week, "sleepHours"),
      steps,
    },
    weightChangeKg: weightChange(week, before),
    cardioMinutes,
    workouts,
    /** Null where there is no verdict: no target, no entry, or a total that lacks days. */
    met: {
      steps: reaches(steps.average, targets?.steps),
      cardio: isWhole ? reaches(cardioMinutes.total, targets?.cardioMinutesWeek) : null,
      workouts: isWhole ? reaches(workouts, targets?.workoutsWeek) : null,
    },
  };
}
export type WeekSummary = ReturnType<typeof summarizeWeek>;
