import { describe, expect, it } from "vitest";

import { endReplacedWorkout } from "./start-workout";

describe("endReplacedWorkout", () => {
  it("closes the current workout and invalidates stale writes", () => {
    const now = new Date("2026-08-11T10:30:00.000Z");

    expect(
      endReplacedWorkout({
        startTime: new Date("2026-08-11T09:15:00.000Z"),
        revision: 12,
        controllerEpoch: 1,
        allSetsCompleted: true,
        now,
      })
    ).toEqual({
      status: "Completed",
      completed: true,
      endTime: now,
      durationMinutes: 75,
      revision: 13,
      controllerEpoch: 2,
    });
  });

  it("ends a workout with unfinished sets as Partial", () => {
    expect(
      endReplacedWorkout({
        startTime: new Date("2026-08-11T09:15:00.000Z"),
        revision: 12,
        controllerEpoch: 1,
        allSetsCompleted: false,
        now: new Date("2026-08-11T10:30:00.000Z"),
      })
    ).toMatchObject({ status: "Partial", completed: false });
  });

  it("never stores a negative duration", () => {
    const now = new Date("2026-08-11T10:00:00.000Z");

    expect(
      endReplacedWorkout({
        startTime: new Date("2026-08-11T10:01:00.000Z"),
        revision: 0,
        controllerEpoch: 3,
        allSetsCompleted: true,
        now,
      }).durationMinutes
    ).toBe(0);
  });
});
