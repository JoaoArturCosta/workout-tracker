import type { ReviewWeek, TrendWeek } from "@/components/reviews/types";
import { differenceOf, type ComparedField } from "@/lib/checkins/summary";

const AVERAGES = [
  "caloriesKcal",
  "proteinG",
  "carbsG",
  "fatG",
  "sleepHours",
] as const satisfies readonly ComparedField[];

export type NumberName =
  | "weightKg"
  | (typeof AVERAGES)[number]
  | "steps"
  | "cardioMinutesWeek"
  | "workoutsWeek";

export interface NumberRow {
  name: NumberName;
  /** How many days have a value, for an average. */
  days?: number;
  now: number | null;
  before: number | null;
  change: number | null;
  target: number | null;
  /** From the target. Null: there is none, or it is too early to say. */
  difference: number | null;
  isBelow?: boolean;
}

/** The averages and totals of a week beside the week before it and the targets. */
export function numbersOf(
  { summary, targets, ended }: ReviewWeek["week"],
  before: TrendWeek | undefined
): NumberRow[] {
  const last = before?.summary;
  const target = (name: keyof NonNullable<typeof targets>) => targets?.[name] ?? null;
  /** A total can still reach its target until the week has ended. */
  const verdict = (met: boolean | null, difference: number | null) =>
    met || (met === false && ended) ? { difference, isBelow: !met } : { difference: null };

  const steps = summary.averages.steps;
  const cardio = summary.cardioMinutes.total;
  const lastSteps = last?.averages.steps.average ?? null;
  const lastCardio = last?.cardioMinutes.total ?? null;
  return [
    {
      name: "weightKg",
      days: summary.averages.weightKg.days,
      now: summary.averages.weightKg.average,
      before: last?.averages.weightKg.average ?? null,
      // Of the averages before they are rounded, so not the difference of the two shown.
      change: summary.weightChangeKg,
      target: null,
      difference: null,
    },
    ...AVERAGES.map((name) => {
      const { average: now, days } = summary.averages[name];
      const then = last?.averages[name].average ?? null;
      return {
        name,
        days,
        now,
        before: then,
        change: differenceOf(name, now, then),
        target: target(name),
        difference: summary.fromTarget[name],
      };
    }),
    {
      name: "steps",
      days: steps.days,
      now: steps.average,
      before: lastSteps,
      change: differenceOf("steps", steps.average, lastSteps),
      target: target("steps"),
      ...verdict(summary.met.steps, differenceOf("steps", steps.average, target("steps"))),
    },
    {
      name: "cardioMinutesWeek",
      now: cardio,
      before: lastCardio,
      change: differenceOf("cardioMinutes", cardio, lastCardio),
      target: target("cardioMinutesWeek"),
      ...verdict(
        summary.met.cardio,
        differenceOf("cardioMinutes", cardio, target("cardioMinutesWeek"))
      ),
    },
    {
      name: "workoutsWeek",
      now: summary.workouts,
      before: last?.workouts ?? null,
      change: last ? summary.workouts - last.workouts : null,
      target: target("workoutsWeek"),
      ...verdict(summary.met.workouts, summary.workouts - (target("workoutsWeek") ?? 0)),
    },
  ];
}
