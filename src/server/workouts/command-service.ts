import type {
  CommandEnvelope,
  SetResult,
  WorkoutCommand,
  WorkoutStatus,
} from "@/lib/workouts/contracts";
import {
  WorkoutTransitionError,
  applyWorkoutCommand,
  isEnded,
  type WorkoutStateSet,
} from "@/lib/workouts/state-machine";
import { describeForLog } from "@/server/api/log-error";

export type CommandSetResult = SetResult;

export type CommandSet = WorkoutStateSet;

export type CommandWorkout = {
  id: string;
  userId: string;
  status: WorkoutStatus;
  revision: number;
  controllerDeviceId: string | null;
  controllerEpoch: number;
  startTime: Date;
  endTime: Date | null;
  durationMinutes: number | null;
  sets: CommandSet[];
};

export type WorkoutCommandEnvelope = CommandEnvelope;

export type CommandResult = {
  sessionId: string;
  status: WorkoutStatus;
  revision: number;
  controllerEpoch: number;
  sets: CommandSet[];
};

export type StoredCommandReceipt = {
  result: CommandResult;
  postCommitEffect?: unknown;
};

type ReceiptKey = {
  operationId: string;
  sessionId: string;
  userId: string;
};

export type WorkoutCommandTransaction = {
  findReceipt(key: ReceiptKey): Promise<StoredCommandReceipt | null>;
  lockWorkout(input: {
    sessionId: string;
    userId: string;
  }): Promise<CommandWorkout | null>;
  saveWorkout(workout: CommandWorkout): Promise<void>;
  saveReceipt(
    key: ReceiptKey &
      StoredCommandReceipt & {
        commandType: WorkoutCommand["type"];
        controllerEpoch: number;
        expectedRevision: number;
      }
  ): Promise<void>;
  cancelScheduledRest(sessionId: string, now: Date): Promise<void>;
  scheduleRest(input: {
    sessionId: string;
    completedSetId: string;
    currentSetId: string;
    controllerEpoch: number;
    startedAt: Date;
    now: Date;
  }): Promise<{ restId: string; token: string; dueAt: Date } | null>;
};

export type WorkoutCommandStore = {
  transaction<T>(
    run: (tx: WorkoutCommandTransaction) => Promise<T>
  ): Promise<T>;
};

export type WorkoutCommandHookContext = {
  before: CommandWorkout;
  after: CommandWorkout;
  command: WorkoutCommand;
  envelope: WorkoutCommandEnvelope;
  /** When the athlete did it, which is before `now` after time offline. */
  occurredAt: Date;
  now: Date;
};

export type WorkoutCommandHooks = {
  afterTransition?(
    tx: WorkoutCommandTransaction,
    context: WorkoutCommandHookContext
  ): Promise<unknown>;
  afterCommit?(effect: unknown): Promise<void>;
};

export type WorkoutCommandErrorCode =
  | "WORKOUT_NOT_FOUND"
  | "STALE_REVISION"
  | "STALE_CONTROLLER"
  | "INVALID_TRANSITION";

export class WorkoutCommandError extends Error {
  constructor(
    readonly code: WorkoutCommandErrorCode,
    message: string,
    readonly transitionCode?: string
  ) {
    super(message);
    this.name = "WorkoutCommandError";
  }
}

const applyCommand = (
  workout: CommandWorkout,
  command: WorkoutCommand,
  now: Date
): CommandWorkout => {
  try {
    return applyWorkoutCommand(workout, command, now);
  } catch (error) {
    if (error instanceof WorkoutTransitionError) {
      throw new WorkoutCommandError(
        "INVALID_TRANSITION",
        error.message,
        error.code
      );
    }
    throw error;
  }
};

/** Close a workout that a command just ended. */
export const withEndTime = (
  workout: CommandWorkout,
  endTime: Date
): CommandWorkout => ({
  ...workout,
  endTime,
  durationMinutes: Math.max(
    0,
    Math.round((endTime.getTime() - workout.startTime.getTime()) / 60_000)
  ),
});

const toResult = (workout: CommandWorkout): CommandResult => ({
  sessionId: workout.id,
  status: workout.status,
  revision: workout.revision,
  controllerEpoch: workout.controllerEpoch,
  sets: workout.sets,
});

export const executeWorkoutCommand = async ({
  store,
  userId,
  envelope,
  hooks = {},
  now = new Date(),
}: {
  store: WorkoutCommandStore;
  userId: string;
  envelope: WorkoutCommandEnvelope;
  hooks?: WorkoutCommandHooks;
  now?: Date;
}): Promise<{ result: CommandResult; replayed: boolean }> => {
  const transactionResult = await store.transaction(async (tx) => {
    const receiptKey = {
      operationId: envelope.operationId,
      sessionId: envelope.sessionId,
      userId,
    };
    const priorReceipt = await tx.findReceipt(receiptKey);
    if (priorReceipt) {
      return { receipt: priorReceipt, replayed: true };
    }

    const before = await tx.lockWorkout({
      sessionId: envelope.sessionId,
      userId,
    });
    if (!before) {
      throw new WorkoutCommandError(
        "WORKOUT_NOT_FOUND",
        "Workout not found"
      );
    }
    // A matching command can commit while this request waits on the workout
    // row lock. Re-read the receipt after the lock so concurrent retries also
    // return the first result instead of failing the revision check.
    const concurrentReceipt = await tx.findReceipt(receiptKey);
    if (concurrentReceipt) {
      return { receipt: concurrentReceipt, replayed: true };
    }
    if (
      before.controllerEpoch !== envelope.controllerEpoch ||
      before.controllerDeviceId !== envelope.deviceId
    ) {
      throw new WorkoutCommandError(
        "STALE_CONTROLLER",
        "The Controlling device changed"
      );
    }
    if (before.revision !== envelope.expectedRevision) {
      throw new WorkoutCommandError(
        "STALE_REVISION",
        "The workout changed before this command"
      );
    }

    const occurredAt = new Date(
      Math.min(
        now.getTime(),
        Math.max(
          before.startTime.getTime(),
          now.getTime() - (envelope.ageMs ?? 0)
        )
      )
    );
    const transitioned = applyCommand(before, envelope.command, occurredAt);
    const after = {
      ...(isEnded(transitioned.status)
        ? withEndTime(transitioned, occurredAt)
        : transitioned),
      revision: before.revision + 1,
    };
    await tx.saveWorkout(after);
    const postCommitEffect = await hooks.afterTransition?.(tx, {
      before,
      after,
      command: envelope.command,
      envelope,
      occurredAt,
      now,
    });
    const receipt: StoredCommandReceipt = {
      result: toResult(after),
      postCommitEffect,
    };
    await tx.saveReceipt({
      ...receiptKey,
      commandType: envelope.command.type,
      controllerEpoch: envelope.controllerEpoch,
      expectedRevision: envelope.expectedRevision,
      ...receipt,
    });

    return { receipt, replayed: false };
  });

  if (
    hooks.afterCommit &&
    transactionResult.receipt.postCommitEffect !== undefined
  ) {
    try {
      await hooks.afterCommit(transactionResult.receipt.postCommitEffect);
    } catch (error) {
      // The first failure makes the client retry. After that the command is
      // saved, so an alert outage must not hold up the rest of the workout.
      if (!transactionResult.replayed) throw error;
      console.error("Post-commit work failed again on replay", describeForLog(error));
    }
  }

  return {
    result: transactionResult.receipt.result,
    replayed: transactionResult.replayed,
  };
};
