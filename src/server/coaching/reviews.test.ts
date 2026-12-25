import { describe, expect, it } from "vitest";

import { versionOf } from "./reviews";

type Seen = Parameters<typeof versionOf>[1];

const DAY = {
  weightKg: null,
  caloriesKcal: null,
  proteinG: null,
  carbsG: null,
  fatG: null,
  sleepHours: null,
  steps: null,
  cardioMinutes: null,
};
const SCORES = { adherence: 8, hunger: 4, sleepQuality: 7, energy: 6, stress: 3, drive: 9 };

/** One invented week with something in everything that a coach compares. */
const WEEK = {
  week: {
    weekStart: "2027-01-25",
    days: [
      { ...DAY, localDate: "2027-01-25", weightKg: 80.25, caloriesKcal: 2200, steps: 8000 },
      { ...DAY, localDate: "2027-01-26", sleepHours: 7.5, cardioMinutes: 0 },
    ],
    checkin: { ...SCORES, summary: "Semana calma" },
    targets: { caloriesKcal: 2100, proteinG: 160, steps: 9000, workoutsWeek: 3 },
  },
  before: {
    weekStart: "2027-01-18",
    days: [{ ...DAY, localDate: "2027-01-19", weightKg: 81, proteinG: 150 }],
    checkin: { ...SCORES, stress: 5, summary: "Outra semana" },
    targets: null,
  },
  workouts: [
    {
      id: "00000000-0000-4000-8000-000000000001",
      status: "Completed",
      localDate: "2027-01-26",
      exercises: [
        {
          exerciseId: "00000000-0000-4000-8000-000000000002",
          mode: "Reps",
          sets: [{ setNumber: 1, externalLoadKg: 82.5, actualReps: 8, actualSeconds: null, rpe: 8 }],
        },
      ],
    },
  ],
} as unknown as Seen;

describe("the digest of a week", () => {
  it("is the same in every release that has the same prefix", () => {
    const relationship = {
      relationshipId: "00000000-0000-4000-8000-000000000003",
      since: "2027-01-26",
    };
    expect(
      versionOf(relationship, WEEK),
      "The recipe of the digest changed, so every stored digest would say that the client " +
        "changed something. Change VERSION_PREFIX in reviews.ts, and then this value."
    ).toBe("1-NoFembVVX11q6g1GqR2aHGA7R_cLneP8j0IEu8mdNE8");
  });
});
