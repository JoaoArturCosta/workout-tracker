import { describe, expect, it } from "vitest";

import { complete, serverWorkout, setId, statuses } from "./fixtures";
import { applyToWorkout } from "./optimistic";

// The rules themselves are tested in lib/workouts/state-machine.test.ts. These
// tests cover the translation to and from the server's workout shape.
const now = new Date("2026-12-22T10:05:00.000Z");
const { result } = complete(3);
const finish = { type: "Finish", sessionSetId: setId(3), result } as const;

describe("applyToWorkout", () => {
  it("writes a completed result to its set only", () => {
    const next = applyToWorkout(serverWorkout(), complete(2, 9), now);

    expect(statuses(next)).toEqual(["Pending", "Completed", "Pending"]);
    expect(next.occurrences[0].sets[1]).toMatchObject({
      setNumber: 2,
      externalLoadKg: 50,
      actualReps: 9,
      completedAt: now.toISOString(),
    });
  });

  it("clears the result again on undo", () => {
    const done = applyToWorkout(serverWorkout(), complete(1), now);
    const next = applyToWorkout(
      done,
      { type: "Undo", sessionSetId: setId(1) },
      now
    );
    expect(next).toEqual(serverWorkout());
  });

  it("starts rest for the next Current set, from the finished exercise", () => {
    const next = applyToWorkout(serverWorkout(), complete(1), now);
    expect(next.rest).toMatchObject({
      currentSetId: setId(2),
      dueAt: "2026-12-22T10:06:00.000Z",
    });
  });

  it("keeps rest on an edit and clears it on skip and undo", () => {
    const resting = applyToWorkout(serverWorkout(), complete(1), now);
    const edit = {
      type: "EditCompletedSet",
      sessionSetId: setId(1),
      result,
    } as const;
    expect(applyToWorkout(resting, edit, now).rest).toEqual(resting.rest);
    for (const command of [
      { type: "SkipSet", sessionSetId: setId(2) },
      { type: "Undo", sessionSetId: setId(1) },
      { type: "SkipRest" },
      { type: "End" },
    ] as const) {
      expect(applyToWorkout(resting, command, now).rest).toBeNull();
    }
  });

  it("skips pending sets when ending early, like the server", () => {
    const done = applyToWorkout(serverWorkout(), complete(1), now);
    const next = applyToWorkout(done, { type: "End" }, now);
    expect(next.status).toBe("Partial");
    expect(statuses(next)).toEqual(["Completed", "Skipped", "Skipped"]);
  });

  it("finishes as Partial when a set was skipped, like the server", () => {
    let workout = applyToWorkout(serverWorkout(), complete(1), now);
    workout = applyToWorkout(
      workout,
      { type: "SkipSet", sessionSetId: setId(2) },
      now
    );
    expect(applyToWorkout(workout, finish, now)).toMatchObject({
      status: "Partial",
      rest: null,
    });
  });

  it("refuses to save the last pending set without Finish", () => {
    let workout = applyToWorkout(serverWorkout(), complete(1), now);
    workout = applyToWorkout(workout, complete(2), now);
    expect(() => applyToWorkout(workout, complete(3), now)).toThrow("Finish");
    expect(applyToWorkout(workout, finish, now).status).toBe("Completed");
  });
});
