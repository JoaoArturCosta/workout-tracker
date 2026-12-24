import { describe, expect, it } from "vitest";

import {
  CoachNotesSchema,
  EffectiveFromSchema,
  IntakeSchema,
  TargetValuesSchema,
} from "./profile";

const accepts = (schema: { safeParse: (value: unknown) => { success: boolean } }, value: unknown) =>
  schema.safeParse(value).success;

// `profiles.integration.test.ts` tries every limit at its edge.
describe("a client's intake", () => {
  it("holds only the fields that were sent", () => {
    expect(IntakeSchema.parse({ goal: "Invented", medication: null })).toEqual({
      goal: "Invented",
      medication: null,
    });
    expect(IntakeSchema.parse({})).toEqual({});
  });

  it("stores a text without the spaces around it, and a blank one as empty", () => {
    expect(IntakeSchema.parse({ goal: "  Invented\ntext " })).toEqual({
      goal: "Invented\ntext",
    });
    expect(IntakeSchema.parse({ goal: " \n " })).toEqual({ goal: null });
  });

  it("refuses a text that Postgres cannot store", () => {
    expect(accepts(IntakeSchema, { goal: "a\0b" })).toBe(false);
    expect(accepts(IntakeSchema, { goal: "\0" })).toBe(false);
  });

  it.each([
    [{ heightCm: 170.5 }, true],
    [{ heightCm: 170.55 }, false],
    [{ targetWeightKg: 72.35 }, true],
    [{ targetWeightKg: 72.355 }, false],
    [{ targetWeightKg: 1e-7 + 72 }, false],
    [{ birthYear: 1990.5 }, false],
    [{ birthYear: Number.NaN }, false],
    [{ birthYear: "1990" }, false],
  ])("has no more decimals than the column: %j", (intake, accepted) => {
    expect(accepts(IntakeSchema, intake)).toBe(accepted);
  });

  it.each(["2027-02-30", "2027-2-3", "+12027-01-01", "0000-00-00", "infinity", "", "now"])(
    "refuses %j as a date",
    (targetDate) => {
      expect(accepts(IntakeSchema, { targetDate })).toBe(false);
      expect(accepts(EffectiveFromSchema, targetDate)).toBe(false);
    }
  );
});

describe("what the coach saves", () => {
  const values = {
    steps: 8000,
    caloriesKcal: 2000,
    proteinG: 120,
    carbsG: 200,
    fatG: 60,
    sleepHours: 7.5,
    cardioMinutesWeek: 90,
    workoutsWeek: 4,
    waterL: 2.5,
  };
  const notes = { planLabel: "Invented", nextPaymentDate: "2027-02-01", notes: null };

  // A save replaces the whole row, so a missing field would clear one silently.
  it.each(Object.keys(values))("needs %s, which may be null", (field) => {
    expect(accepts(TargetValuesSchema, { ...values, [field]: null })).toBe(true);
    expect(accepts(TargetValuesSchema, { ...values, [field]: undefined })).toBe(false);
  });
  it.each(Object.keys(notes))("needs %s, which may be null", (field) => {
    expect(accepts(CoachNotesSchema, { ...notes, [field]: null })).toBe(true);
    expect(accepts(CoachNotesSchema, { ...notes, [field]: undefined })).toBe(false);
  });

  it("refuses a field that nobody listed", () => {
    expect(accepts(TargetValuesSchema, { ...values, notes: "x" })).toBe(false);
    expect(accepts(CoachNotesSchema, { ...notes, goal: "x" })).toBe(false);
    expect(accepts(IntakeSchema, { notes: "x" })).toBe(false);
  });
});
