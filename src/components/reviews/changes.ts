import { cell, rowsOf, type Workout } from "@/components/coaching/training-grid";
import { DAY_FIELDS } from "@/components/checkins/is-logged";
import { numbersOf, type NumberName } from "@/components/reviews/numbers";
import type { ReviewWeek } from "@/components/reviews/types";
import type { DayField } from "@/lib/checkins/summary";
import { SCORE_LIMITS, WEEKLY_LIMITS } from "@/lib/coaching/limits";
import { addDays } from "@/lib/coaching/weeks";

// What is different in a week since the coach looked at it. Each value on the page has
// an id, which is also the one of its element.

const NUMBER_CELLS = ["now", "before", "change", "target", "difference"] as const;
export type NumberCell = (typeof NUMBER_CELLS)[number];
type AnswerName = keyof typeof WEEKLY_LIMITS;
export type TrainingColumn = "thisWeek" | "lastWeek";

export const numberId = (name: NumberName, cell: NumberCell) => `number-${name}-${cell}`;
export const answerId = (name: AnswerName) => `answer-${name}`;
export const lastScoreId = (name: keyof typeof SCORE_LIMITS) => `last-score-${name}`;
export const dayId = (date: string, field: DayField) => `day-${date}-${field}`;
export const setsId = (exercise: string, column: TrainingColumn) => `sets-${exercise}-${column}`;

/** The workouts of one column, of those in the two weeks. */
export const workoutsIn = (column: TrainingColumn, weekStart: string, workouts: Workout[]) =>
  workouts.filter((one) => (one.weekStart === weekStart) === (column === "thisWeek"));

/**
 * Every value that the page shows, by its id, in the order of the page. One without an
 * element there has no id here, because the coach is led to the first that changed.
 */
const valuesOf = ({ week, trend, training: { workouts } }: ReviewWeek) => {
  const values = new Map<string, unknown>();
  const before = trend.at(-2);
  for (const row of numbersOf(week, before)) {
    for (const cell of NUMBER_CELLS) values.set(numberId(row.name, cell), row[cell]);
  }
  // The scores of the week before stand beside those of this one, so not without them.
  if (week.checkin) {
    for (const name of Object.keys(SCORE_LIMITS) as (keyof typeof SCORE_LIMITS)[]) {
      values.set(answerId(name), week.checkin?.[name] ?? null);
      const last = before?.checkin?.[name] ?? null;
      if (last !== null) values.set(lastScoreId(name), last);
    }
    values.set(answerId("summary"), week.checkin.summary);
  }
  for (let day = 0; day < 7; day++) {
    const date = addDays(week.weekStart, day);
    const logged = week.days.find(({ localDate }) => localDate === date);
    for (const field of DAY_FIELDS) values.set(dayId(date, field), logged?.[field] ?? null);
  }
  for (const [exercise] of rowsOf(workouts)) {
    for (const column of ["thisWeek", "lastWeek"] as const) {
      const done = cell(workoutsIn(column, week.weekStart, workouts), exercise)
        .filter(({ sets }) => sets)
        .map(({ workout: { localDate }, sets }) => [
          localDate,
          sets?.map((set) => [set.externalLoadKg, set.actualReps, set.actualSeconds]),
        ]);
      values.set(setsId(exercise, column), done.length > 0 ? JSON.stringify(done) : null);
    }
  }
  return values;
};

/** The ids of the values that are not what they were, in the order of the page. */
export function changesOf(seen: ReviewWeek, now: ReviewWeek): readonly string[] {
  if (seen.version === now.version) return [];
  const before = valuesOf(seen);
  return [...valuesOf(now)].flatMap(([id, value]) =>
    value === (before.get(id) ?? null) ? [] : [id]
  );
}
