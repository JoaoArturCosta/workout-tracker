import type {
  SetResult,
  SetStatus,
  WorkoutCommand,
  WorkoutMode,
  WorkoutStatus,
} from "./contracts";
import { findCurrentSet, findLatestCompletedSet } from "./current-set";

/**
 * The one set of workout rules. The server applies a command with it before
 * saving, and a device applies the same command with it before queueing, so
 * the two cannot disagree about what a command does.
 */
export type WorkoutStateSet = {
  id: string;
  /** Exercise occurrence id: sets of one exercise share a group. */
  exerciseOccurrenceId: string;
  mode: WorkoutMode;
  status: SetStatus;
  completedAt: Date | null;
  result: SetResult | null;
};

export type WorkoutState = {
  status: WorkoutStatus;
  /** In set sequence order. */
  sets: WorkoutStateSet[];
};

export type WorkoutTransitionErrorCode =
  | "WORKOUT_ENDED"
  | "SET_NOT_FOUND"
  | "SET_NOT_CURRENT"
  | "SET_NOT_SKIPPED"
  | "SET_NOT_COMPLETED"
  | "RESULT_MODE_MISMATCH"
  | "FINAL_SET_REQUIRES_FINISH"
  | "FINISH_REQUIRES_FINAL_SET";

export class WorkoutTransitionError extends Error {
  constructor(
    readonly code: WorkoutTransitionErrorCode,
    message: string
  ) {
    super(message);
    this.name = "WorkoutTransitionError";
  }
}

export const isEnded = (status: WorkoutStatus): boolean => status !== "Active";

/**
 * What a command does to the workout's Rest period. Only a newly completed set
 * starts rest: saving a set that `before` already shows as completed is an edit.
 */
export const restAfterCommand = (
  before: WorkoutState,
  command: WorkoutCommand
): "keep" | "cancel" | "schedule" => {
  switch (command.type) {
    case "EditCompletedSet":
      return "keep";
    case "CompleteSet":
    case "SaveSet": {
      const set = before.sets.find(({ id }) => id === command.sessionSetId);
      return set?.status === "Completed" ? "keep" : "schedule";
    }
    default:
      return "cancel";
  }
};

/**
 * The Current set follows completion order, so a completion must sort after
 * every earlier one even when the clock moved back or two syncs share a
 * millisecond.
 */
const nextCompletedAt = (workout: WorkoutState, now: Date): Date => {
  const latest = findLatestCompletedSet(workout.sets)?.completedAt?.getTime();
  return latest === undefined || now.getTime() > latest
    ? now
    : new Date(latest + 1);
};

const requireSet = (workout: WorkoutState, setId: string) => {
  const set = workout.sets.find((candidate) => candidate.id === setId);
  if (!set) {
    throw new WorkoutTransitionError("SET_NOT_FOUND", "Set not found");
  }
  return set;
};

const requireCurrent = (workout: WorkoutState, setId: string) => {
  if (findCurrentSet(workout.sets)?.id !== setId) {
    throw new WorkoutTransitionError(
      "SET_NOT_CURRENT",
      "Only the Current set can change"
    );
  }
};

const replaceSet = <T extends WorkoutState>(
  workout: T,
  setId: string,
  update: Partial<WorkoutStateSet>
): T => ({
  ...workout,
  sets: workout.sets.map((set) =>
    set.id === setId ? { ...set, ...update } : set
  ),
});

const saveResult = <T extends WorkoutState>(
  workout: T,
  setId: string,
  result: SetResult,
  now: Date
): T => {
  const set = requireSet(workout, setId);
  if (set.mode !== result.mode) {
    throw new WorkoutTransitionError(
      "RESULT_MODE_MISMATCH",
      "Set result mode does not match the frozen workout plan"
    );
  }
  return replaceSet(workout, setId, {
    status: "Completed",
    completedAt: set.completedAt ?? nextCompletedAt(workout, now),
    result,
  });
};

const end = <T extends WorkoutState>(
  workout: T,
  status: "Partial" | "Discarded"
): T => ({
  ...workout,
  status,
  sets: workout.sets.map((set) =>
    set.status === "Pending"
      ? { ...set, status: "Skipped", completedAt: null, result: null }
      : set
  ),
});

const allCompleted = (workout: WorkoutState) =>
  workout.sets.every((set) => set.status === "Completed");

/** Apply one command, or throw WorkoutTransitionError and change nothing. */
export const applyWorkoutCommand = <T extends WorkoutState>(
  workout: T,
  command: WorkoutCommand,
  now: Date
): T => {
  if (isEnded(workout.status)) {
    throw new WorkoutTransitionError(
      "WORKOUT_ENDED",
      "Ended workouts cannot change"
    );
  }
  const pendingCount = workout.sets.filter(
    (set) => set.status === "Pending"
  ).length;

  switch (command.type) {
    // Both save a result on any set. CompleteSet stays for queued commands
    // and open tabs from before the two were the same.
    case "CompleteSet":
    case "SaveSet": {
      const set = requireSet(workout, command.sessionSetId);
      if (set.status === "Pending" && pendingCount === 1) {
        throw new WorkoutTransitionError(
          "FINAL_SET_REQUIRES_FINISH",
          "The final pending set must use Finish"
        );
      }
      const saved = saveResult(workout, set.id, command.result, now);
      return set.status !== "Completed" && allCompleted(saved)
        ? { ...saved, status: "Completed" }
        : saved;
    }
    case "Finish": {
      requireCurrent(workout, command.sessionSetId);
      if (pendingCount !== 1) {
        throw new WorkoutTransitionError(
          "FINISH_REQUIRES_FINAL_SET",
          "Finish requires the final pending set"
        );
      }
      const saved = saveResult(
        workout,
        command.sessionSetId,
        command.result,
        now
      );
      return { ...saved, status: allCompleted(saved) ? "Completed" : "Partial" };
    }
    case "EditCompletedSet": {
      if (requireSet(workout, command.sessionSetId).status !== "Completed") {
        throw new WorkoutTransitionError(
          "SET_NOT_COMPLETED",
          "Only a completed set can be edited"
        );
      }
      return saveResult(workout, command.sessionSetId, command.result, now);
    }
    case "SkipSet":
      requireCurrent(workout, command.sessionSetId);
      return replaceSet(workout, command.sessionSetId, {
        status: "Skipped",
        completedAt: null,
        result: null,
      });
    case "RestoreSet":
      if (requireSet(workout, command.sessionSetId).status !== "Skipped") {
        throw new WorkoutTransitionError(
          "SET_NOT_SKIPPED",
          "Only a skipped set can be restored"
        );
      }
      return replaceSet(workout, command.sessionSetId, {
        status: "Pending",
        completedAt: null,
        result: null,
      });
    case "Undo":
      if (requireSet(workout, command.sessionSetId).status !== "Completed") {
        throw new WorkoutTransitionError(
          "SET_NOT_COMPLETED",
          "Only a completed set can be undone"
        );
      }
      return replaceSet(workout, command.sessionSetId, {
        status: "Pending",
        completedAt: null,
        result: null,
      });
    case "SkipRest":
      return workout;
    case "End":
      return allCompleted(workout)
        ? { ...workout, status: "Completed" }
        : end(workout, "Partial");
    case "Discard":
      return end(workout, "Discarded");
  }
};
