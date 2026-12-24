import { describe, expect, it } from "vitest";

import type { TargetValues } from "@/lib/coaching/profile";
import { summarizeWeek, type DayValues, type WeekToSummarize } from "./summary";

const EMPTY: DayValues = {
  weightKg: null,
  caloriesKcal: null,
  proteinG: null,
  carbsG: null,
  fatG: null,
  sleepHours: null,
  steps: null,
  cardioMinutes: null,
};
const NO_TARGETS: TargetValues = {
  steps: null,
  caloriesKcal: null,
  proteinG: null,
  carbsG: null,
  fatG: null,
  sleepHours: null,
  cardioMinutesWeek: null,
  workoutsWeek: null,
  waterL: null,
};
const rows = <F extends keyof DayValues>(field: F, values: readonly DayValues[F][]) =>
  values.map((value): DayValues => ({ ...EMPTY, [field]: value }));
const summary = (input: Partial<WeekToSummarize>) =>
  summarizeWeek({
    week: [],
    before: [],
    workouts: 0,
    targets: null,
    isWhole: true,
    ended: true,
    ...input,
  });

// What a spreadsheet shows for ROUND(AVERAGE(…)) with the same invented numbers.
describe("an average", () => {
  it.each([
    ["seven days", "weightKg", [80, 80.2, 79.9, 80.1, 79.8, 79.7, 79.6], 79.9, 7],
    ["an empty day, which does not count", "weightKg", [80, null, 79, null], 79.5, 2],
    ["no value", "weightKg", [null, null], null, 0],
    ["no row", "weightKg", [], null, 0],
    ["a typed zero, which counts", "steps", [0, 9001], 4501, 2],
    ["an exact half, 80.255", "weightKg", [80.25, 80.26], 80.26, 2],
    ["an exact half, 6.75", "sleepHours", [7, 8.6, 8.3, 5.7, 5, 5.9], 6.8, 6],
    ["a third, rounded down", "caloriesKcal", [2000, 2000, 2001], 2000, 3],
    ["two thirds, rounded up", "proteinG", [150, 151, 151], 151, 3],
    ["a sum that binary cannot hold", "sleepHours", [0.1, 0.2, 0.3], 0.2, 3],
  ] as const)("of %s", (_, field, values, average, days) => {
    expect(summary({ week: rows(field, values) }).averages[field]).toEqual({ average, days });
  });
});

describe("the weight change", () => {
  it.each([
    ["down", [79.5, 79.7], [80.4, 80.2], -0.7],
    // They are 80.015 and 80.003, shown as 80.02 and 80.00, which are 0.02 apart.
    ["of averages that are not rounded first", [80.01, 80.02], [80.01, 80, 80], 0.01],
    // They are 80.005 and 80.003, shown as 80.01 and 80.00.
    ["that is less than it looks", [80, 80.01], [80, 80, 80.01], 0],
    ["a half, away from zero", [80, 80.01], [80], 0.01],
    ["a half below zero, away from zero", [80], [80, 80.01], -0.01],
    ["none", [80], [80], 0],
    ["no weight in the week before", [80], [null], null],
    ["no weight in this week", [null], [80], null],
  ] as const)("%s", (_, week, before, change) => {
    const { weightChangeKg } = summary({
      week: rows("weightKg", week),
      before: rows("weightKg", before),
    });
    expect(weightChangeKg).toBe(change);
  });
});

describe("cardio", () => {
  it.each([
    ["the total and not an average", [30, null, 45], { total: 75, days: 2 }],
    ["a typed zero", [0], { total: 0, days: 1 }],
    ["nothing logged", [null], { total: null, days: 0 }],
  ])("is %s", (_, values, expected) => {
    expect(summary({ week: rows("cardioMinutes", values) }).cardioMinutes).toEqual(expected);
  });
});

describe("the difference from a target", () => {
  it.each([
    ["over", "sleepHours", [7.8], 7.5, 0.3],
    ["under", "caloriesKcal", [2000, 2100], 2150, -100],
    ["none", "proteinG", [150], 150, 0],
    // 2080.5 shows as 2081, and the two numbers shown are the ones compared.
    ["from the average as it is shown", "caloriesKcal", [2080, 2081], 2082, -1],
    ["from a target of zero", "carbsG", [20], 0, 20],
    ["no target", "fatG", [60], null, null],
    ["no value", "fatG", [null], 60, null],
  ] as const)("is %s", (_, field, values, target, difference) => {
    const targets = { ...NO_TARGETS, [field]: target };
    expect(summary({ week: rows(field, values), targets }).fromTarget).toEqual({
      caloriesKcal: null,
      proteinG: null,
      carbsG: null,
      fatG: null,
      sleepHours: null,
      [field]: difference,
    });
  });

  it("is nothing without targets", () => {
    const { fromTarget } = summary({ week: rows("sleepHours", [7]), targets: null });
    expect(Object.values(fromTarget)).toEqual([null, null, null, null, null]);
  });
});

describe("whether a target was met", () => {
  const targets = { ...NO_TARGETS, steps: 10_000, cardioMinutesWeek: 90, workoutsWeek: 4 };
  const day = (steps: number | null, cardioMinutes: number | null): DayValues => ({
    ...EMPTY,
    steps,
    cardioMinutes,
  });

  it.each([
    ["each reached exactly", [day(9000, 45), day(11_000, 45)], 4, [true, true, true]],
    ["one short of each", [day(9999, 89)], 3, [false, false, false]],
    // 9999.5 shows as 10,000, and what is shown is what is judged.
    ["steps that show the target", [day(10_000, 90), day(9999, 0)], 5, [true, true, true]],
    ["steps that show one less", [day(10_000, 90), day(9998, 0)], 5, [false, true, true]],
    // No workout is a real count. No entry for steps or cardio is not.
    ["nothing logged", [], 0, [null, null, false]],
  ] as const)("%s", (_, week, workouts, [steps, cardio, count]) => {
    expect(summary({ week, workouts, targets }).met).toEqual({ steps, cardio, workouts: count });
  });

  it("is not said for a total of a week that began before the coaching did", () => {
    const week = [day(10_000, 90)];
    const partial = summary({ week, workouts: 4, targets, isWhole: false });
    expect(partial.met).toEqual({ steps: true, cardio: null, workouts: null });
    expect(partial.cardioMinutes).toEqual({ total: 90, days: 1 });
    expect(partial.workouts).toBe(4);
  });

  it("is not said for the steps of a week that has not ended, whose average can still fall", () => {
    const now = { week: [day(12_000, 90)], workouts: 4, targets, ended: false };
    expect(summary(now).met).toEqual({ steps: null, cardio: true, workouts: true });
  });

  it("is not said without a target", () => {
    const nothing = { steps: null, cardio: null, workouts: null };
    const week = [day(1, 1)];
    expect(summary({ week, workouts: 1, targets: NO_TARGETS }).met).toEqual(nothing);
    expect(summary({ week, workouts: 1, targets: null }).met).toEqual(nothing);
  });

  it("is true for a target of zero", () => {
    const zero = { ...NO_TARGETS, steps: 0, cardioMinutesWeek: 0, workoutsWeek: 0 };
    expect(summary({ week: [day(0, 0)], targets: zero }).met).toEqual({
      steps: true,
      cardio: true,
      workouts: true,
    });
  });
});
