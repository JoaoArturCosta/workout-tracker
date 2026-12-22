import type { SessionWithExercises } from "@/lib/types";
import type { WorkoutCommand } from "@/lib/workouts/contracts";
import { findCurrentSet } from "@/lib/workouts/current-set";
import {
  applyWorkoutCommand,
  isEnded,
  restAfterCommand,
  type WorkoutState,
  type WorkoutStateSet,
} from "@/lib/workouts/state-machine";

type ServerSet = SessionWithExercises["occurrences"][number]["sets"][number];

const toStateSet = (
  set: ServerSet,
  exerciseOccurrenceId: string
): WorkoutStateSet => ({
  id: set.id,
  exerciseOccurrenceId,
  mode: set.mode,
  status: set.status,
  completedAt: set.completedAt ? new Date(set.completedAt) : null,
  result:
    set.status !== "Completed"
      ? null
      : set.mode === "Reps"
        ? {
            mode: "Reps",
            externalLoadKg: set.externalLoadKg,
            actualReps: set.actualReps ?? 0,
            actualSeconds: null,
            rpe: set.rpe,
          }
        : {
            mode: "Duration",
            externalLoadKg: set.externalLoadKg,
            actualReps: null,
            actualSeconds: set.actualSeconds ?? 0,
            rpe: set.rpe,
          },
});

const fromStateSet = (set: ServerSet, next: WorkoutStateSet): ServerSet => ({
  ...set,
  status: next.status,
  completedAt: next.completedAt?.toISOString() ?? null,
  externalLoadKg: next.result?.externalLoadKg ?? 0,
  actualReps: next.result?.actualReps ?? null,
  actualSeconds: next.result?.actualSeconds ?? null,
  rpe: next.result?.rpe ?? null,
});

/**
 * Apply one command to the server's workout shape with the shared rules.
 * Throws WorkoutTransitionError when the command is not allowed.
 */
export function applyToWorkout(
  workout: SessionWithExercises,
  command: WorkoutCommand,
  now: Date
): SessionWithExercises {
  const before: WorkoutState = {
    status: workout.status,
    sets: workout.occurrences.flatMap((occurrence) =>
      occurrence.sets.map((set) => toStateSet(set, occurrence.id))
    ),
  };
  const next = applyWorkoutCommand(before, command, now);
  const byId = new Map(next.sets.map((set) => [set.id, set]));

  return {
    ...workout,
    status: next.status,
    rest: nextRest(workout, before, command, next, now),
    occurrences: workout.occurrences.map((occurrence) => ({
      ...occurrence,
      sets: occurrence.sets.map((set) => fromStateSet(set, byId.get(set.id)!)),
    })),
  };
}

function nextRest(
  workout: SessionWithExercises,
  before: WorkoutState,
  command: WorkoutCommand,
  next: WorkoutState,
  now: Date
): SessionWithExercises["rest"] {
  const rule = restAfterCommand(before, command);
  if (rule === "keep") return workout.rest;
  if (rule === "cancel" || isEnded(next.status) || !("sessionSetId" in command)) {
    return null;
  }

  const currentSet = findCurrentSet(next.sets);
  const completedIn = workout.occurrences.find((occurrence) =>
    occurrence.sets.some((set) => set.id === command.sessionSetId)
  );
  if (!currentSet || !completedIn) return null;
  return {
    // The server gives the Rest period its real ID.
    id: `local-${command.sessionSetId}`,
    currentSetId: currentSet.id,
    startedAt: now.toISOString(),
    dueAt: new Date(
      now.getTime() + completedIn.restTimeSeconds * 1_000
    ).toISOString(),
  };
}
