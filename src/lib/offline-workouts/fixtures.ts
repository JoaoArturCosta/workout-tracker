import type { SessionWithExercises } from "@/lib/types";
import type { WorkoutCommand } from "@/lib/workouts/contracts";

/** Test data for the offline store and the session view. */
export const USER_A = "user-a";
export const USER_B = "user-b";
export const SESSION_ID = "220011b7-6a4f-42fa-bb28-abda47f42258";
export const DEVICE_A = "49e69318-31d0-42bd-96f7-b767710065c2";
export const DEVICE_B = "2ed6289b-7aad-479b-84e3-f8f9b3fc063b";

export const setId = (n: number) =>
  `00000000-0000-4000-8000-00000000000${n}`;

export const complete = (
  n: number,
  reps = 8
): Extract<WorkoutCommand, { type: "SaveSet" }> => ({
  type: "SaveSet",
  sessionSetId: setId(n),
  result: {
    mode: "Reps",
    externalLoadKg: 50,
    actualReps: reps,
    actualSeconds: null,
    rpe: null,
  },
});

/** Two exercises, with sets 1 and 2, then set 3, all pending. */
export function serverWorkout(
  change: Partial<SessionWithExercises> = {}
): SessionWithExercises {
  const pending = (n: number, setNumber: number) => ({
    id: setId(n),
    setNumber,
    mode: "Reps" as const,
    status: "Pending" as const,
    completedAt: null,
    externalLoadKg: 0,
    actualReps: null,
    actualSeconds: null,
    rpe: null,
  });
  const exercise = (id: string, sets: unknown[]) => ({
    id,
    exerciseId: `exercise-${id}`,
    exerciseName: id,
    mode: "Reps",
    repsMin: 8,
    repsMax: 12,
    targetSeconds: null,
    restTimeSeconds: 60,
    sets,
  });
  return {
    id: SESSION_ID,
    userId: USER_A,
    templateId: "template",
    templateName: "Push",
    status: "Active",
    revision: 3,
    controllerEpoch: 1,
    controllerDeviceId: DEVICE_A,
    startTime: "2026-12-22T10:00:00.000Z",
    rest: null,
    occurrences: [
      exercise("bench", [pending(1, 1), pending(2, 2)]),
      exercise("row", [pending(3, 1)]),
    ],
    ...change,
  } as unknown as SessionWithExercises;
}

export const statuses = (workout: SessionWithExercises) =>
  workout.occurrences.flatMap(({ sets }) => sets.map(({ status }) => status));
