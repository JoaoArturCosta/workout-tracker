import { describe, expect, it } from "vitest";

import type { SetResult, WorkoutCommand } from "./contracts";
import { findCurrentSet } from "./current-set";
import {
  applyWorkoutCommand,
  restAfterCommand,
  type WorkoutState,
} from "./state-machine";

const now = new Date("2026-07-27T11:00:00.000Z");
const result: SetResult = {
  mode: "Reps",
  externalLoadKg: 20,
  actualReps: 8,
  actualSeconds: null,
  rpe: null,
};

const activeWorkout = (
  statuses: Array<"Pending" | "Completed" | "Skipped">,
  groups: string[] = ["occ-1"]
): WorkoutState => ({
  status: "Active",
  sets: statuses.map((status, index) => ({
    id: `set-${index + 1}`,
    exerciseOccurrenceId: groups[index % groups.length],
    mode: "Reps",
    status,
    completedAt:
      status === "Completed"
        ? new Date(`2026-07-27T10:0${index}:00.000Z`)
        : null,
    result: status === "Completed" ? { ...result, externalLoadKg: 10 } : null,
  })),
});

const save = (id: string): WorkoutCommand => ({
  type: "SaveSet",
  sessionSetId: id,
  result,
});
const statuses = (workout: WorkoutState) =>
  workout.sets.map((set) => set.status);
const code = (expected: string) => expect.objectContaining({ code: expected });

describe("completing a set", () => {
  it.each(["CompleteSet", "SaveSet"] as const)(
    "%s completes the Current set or any other pending set",
    (type) => {
      for (const id of ["set-1", "set-2"]) {
        const next = applyWorkoutCommand(
          activeWorkout(["Pending", "Pending", "Pending"]),
          { type, sessionSetId: id, result },
          now
        );
        expect(next.status).toBe("Active");
        expect(next.sets.find((set) => set.id === id)).toMatchObject({
          status: "Completed",
          completedAt: now,
          result,
        });
        expect(statuses(next).filter((s) => s === "Pending")).toHaveLength(2);
      }
    }
  );

  it("moves Current to the exercise completed last", () => {
    const saved = applyWorkoutCommand(
      activeWorkout(Array(5).fill("Pending"), ["a", "b", "b", "b", "c"]),
      save("set-4"),
      now
    );
    expect(findCurrentSet(saved.sets)?.id).toBe("set-2");
  });

  it("keeps completion order when the clock moved back", () => {
    const workout = activeWorkout(
      ["Pending", "Completed", "Pending", "Pending"],
      ["a", "b"]
    );
    const next = applyWorkoutCommand(
      workout,
      save("set-1"),
      new Date("2026-07-27T09:00:00.000Z")
    );
    expect(next.sets[0].completedAt?.getTime()).toBe(
      workout.sets[1].completedAt!.getTime() + 1
    );
    expect(findCurrentSet(next.sets)?.id).toBe("set-3");
  });

  it("completes a skipped set, and ends Completed when that fills the plan", () => {
    expect(
      applyWorkoutCommand(activeWorkout(["Pending", "Skipped"]), save("set-2"), now)
        .status
    ).toBe("Active");
    expect(
      applyWorkoutCommand(
        activeWorkout(["Completed", "Skipped"]),
        save("set-2"),
        now
      ).status
    ).toBe("Completed");
  });

  it("changes only the result of a set that is already completed", () => {
    const workout = activeWorkout(["Completed", "Pending"]);
    const next = applyWorkoutCommand(workout, save("set-1"), now);
    expect(next.status).toBe("Active");
    expect(next.sets[0]).toEqual({ ...workout.sets[0], result });
  });

  it("rejects the final pending set and a result of another mode", () => {
    expect(() =>
      applyWorkoutCommand(activeWorkout(["Completed", "Pending"]), save("set-2"), now)
    ).toThrowError(code("FINAL_SET_REQUIRES_FINISH"));
    expect(() =>
      applyWorkoutCommand(
        activeWorkout(["Pending", "Pending"]),
        {
          type: "SaveSet",
          sessionSetId: "set-1",
          result: { ...result, mode: "Duration", actualReps: null, actualSeconds: 30 },
        },
        now
      )
    ).toThrowError(code("RESULT_MODE_MISMATCH"));
  });
});

describe("Finish", () => {
  const finish = (id: string): WorkoutCommand => ({
    type: "Finish",
    sessionSetId: id,
    result,
  });

  it("ends Completed only when every planned set is completed", () => {
    expect(
      applyWorkoutCommand(activeWorkout(["Completed", "Pending"]), finish("set-2"), now)
        .status
    ).toBe("Completed");
    expect(
      applyWorkoutCommand(activeWorkout(["Skipped", "Pending"]), finish("set-2"), now)
        .status
    ).toBe("Partial");
  });

  it("requires the final pending set", () => {
    expect(() =>
      applyWorkoutCommand(activeWorkout(["Pending", "Pending"]), finish("set-1"), now)
    ).toThrowError(code("FINISH_REQUIRES_FINAL_SET"));
    expect(() =>
      applyWorkoutCommand(activeWorkout(["Completed", "Pending"]), finish("set-1"), now)
    ).toThrowError(code("SET_NOT_CURRENT"));
  });
});

describe("other set commands", () => {
  it("edits a completed set only", () => {
    const workout = activeWorkout(["Completed", "Pending"]);
    const edit = (id: string): WorkoutCommand => ({
      type: "EditCompletedSet",
      sessionSetId: id,
      result,
    });
    expect(applyWorkoutCommand(workout, edit("set-1"), now).sets[0]).toEqual({
      ...workout.sets[0],
      result,
    });
    expect(() => applyWorkoutCommand(workout, edit("set-2"), now)).toThrowError(
      code("SET_NOT_COMPLETED")
    );
  });

  it("skips only the Current set, and restores only a skipped set", () => {
    const workout = activeWorkout(["Pending", "Pending"]);
    const skipped = applyWorkoutCommand(
      workout,
      { type: "SkipSet", sessionSetId: "set-1" },
      now
    );
    expect(statuses(skipped)).toEqual(["Skipped", "Pending"]);
    expect(
      statuses(
        applyWorkoutCommand(skipped, { type: "RestoreSet", sessionSetId: "set-1" }, now)
      )
    ).toEqual(["Pending", "Pending"]);
    expect(() =>
      applyWorkoutCommand(workout, { type: "SkipSet", sessionSetId: "set-2" }, now)
    ).toThrowError(code("SET_NOT_CURRENT"));
    expect(() =>
      applyWorkoutCommand(workout, { type: "RestoreSet", sessionSetId: "set-1" }, now)
    ).toThrowError(code("SET_NOT_SKIPPED"));
  });

  it("undoes any completed set and drops its result", () => {
    const next = applyWorkoutCommand(
      activeWorkout(["Completed", "Completed", "Pending"]),
      { type: "Undo", sessionSetId: "set-1" },
      now
    );
    expect(statuses(next)).toEqual(["Pending", "Completed", "Pending"]);
    expect(next.sets[0]).toMatchObject({ completedAt: null, result: null });
  });
});

describe("ending", () => {
  it.each([
    ["End", "Partial"],
    ["Discard", "Discarded"],
  ] as const)("%s gives %s and skips what is pending", (type, status) => {
    const next = applyWorkoutCommand(
      activeWorkout(["Completed", "Pending", "Skipped"]),
      { type },
      now
    );
    expect(next.status).toBe(status);
    expect(statuses(next)).toEqual(["Completed", "Skipped", "Skipped"]);
  });

  it.each(["Completed", "Partial", "Discarded"] as const)(
    "accepts nothing after %s",
    (status) => {
      const ended = { ...activeWorkout(["Completed", "Pending"]), status };
      const commands: WorkoutCommand[] = [
        save("set-1"),
        { type: "EditCompletedSet", sessionSetId: "set-1", result },
        { type: "Undo", sessionSetId: "set-1" },
        { type: "SkipRest" },
        { type: "End" },
        { type: "Discard" },
      ];
      for (const command of commands) {
        expect(() => applyWorkoutCommand(ended, command, now)).toThrowError(
          code("WORKOUT_ENDED")
        );
      }
    }
  );
});

it("schedules rest after a completion, keeps it on edits and cancels it otherwise", () => {
  const before = activeWorkout(["Completed", "Pending", "Skipped"]);
  expect(restAfterCommand(before, save("set-2"))).toBe("schedule");
  expect(restAfterCommand(before, save("set-3"))).toBe("schedule");
  // A second tab can save a set it still shows as pending.
  expect(restAfterCommand(before, save("set-1"))).toBe("keep");
  expect(
    restAfterCommand(before, { type: "EditCompletedSet", sessionSetId: "set-1", result })
  ).toBe("keep");
  for (const command of [
    { type: "SkipRest" },
    { type: "End" },
    { type: "Undo", sessionSetId: "set-1" },
    { type: "Finish", sessionSetId: "set-1", result },
  ] as WorkoutCommand[]) {
    expect(restAfterCommand(before, command)).toBe("cancel");
  }
});
