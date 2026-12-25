import type { FailureKey } from "@/lib/i18n/failure-key";
import type { SessionWithExercises } from "@/lib/types";
import type { CommandEnvelope } from "@/lib/workouts/contracts";
import type { Block, LocalWorkout } from "./models";
import {
  acknowledge,
  adoptServer,
  beginAttempt,
  block,
  isFailing,
  listUnclaimedWorkouts,
  listUnsyncedWorkouts,
  recordServerFailure,
} from "./store";

export type CommandSender = (
  envelope: CommandEnvelope,
  signal: AbortSignal
) => Promise<{ revision: number }>;

export type SendFailure =
  | { type: "blocked"; block: Block }
  | { type: "retry"; reason: "network" | "server" | "signed-out" };

/** What a failed send means. Anything not clearly final is tried again. */
export function classifyFailure(error: unknown): SendFailure {
  // A tRPC client error: `data` is set only when our own API answered.
  const { data, meta, message } = (error ?? {}) as {
    data?: { httpStatus?: number; domainErrorCode?: string; code?: string };
    meta?: { response?: { status?: number } };
    message?: string;
  };
  const status = data?.httpStatus;
  if (status === 401) return { type: "retry", reason: "signed-out" };
  if (status && status >= 400 && status < 500 && ![408, 429].includes(status)) {
    const code = data.domainErrorCode ?? data.code ?? "REJECTED";
    return {
      type: "blocked",
      block: {
        kind: code.startsWith("STALE_") ? "stale" : "rejected",
        code,
        message: message ?? "The server rejected a change",
      },
    };
  }
  const answered = status ?? meta?.response?.status ?? 0;
  return { type: "retry", reason: answered >= 500 ? "server" : "network" };
}

/** "settled": nothing left that may be sent. */
export type DrainOutcome = "settled" | "retry" | "signed-out";
export interface DrainResult {
  outcome: DrainOutcome;
  /** Commands the server saved during this drain. */
  acknowledged: number;
}

const SEND_TIMEOUT_MS = 15_000;

interface Drain {
  promise: Promise<DrainResult>;
  /** Something changed since the queue was last read. */
  again: boolean;
}
const drains = new Map<string, Drain>();

/**
 * Send a workout's queued commands in order. Calls during a drain join it, so
 * this tab never sends one command twice at once; between tabs, the server's
 * receipts and the store's "still first" check do that job.
 *
 * Rejects only when local storage fails.
 */
export function drainOutbox(
  sessionId: string,
  send: CommandSender,
  /** Whose commands to send. For null, nobody's. */
  userId: string | null
): Promise<DrainResult> {
  const running = drains.get(sessionId);
  if (running) {
    running.again = true;
    return running.promise;
  }

  const drain: Drain = { again: false, promise: undefined as never };
  drains.set(sessionId, drain);
  drain.promise = (async () => {
    let acknowledged = 0;
    try {
      let outcome: DrainOutcome;
      do {
        drain.again = false;
        const pass = await sendAll(sessionId, send, userId);
        acknowledged += pass.acknowledged;
        outcome = pass.outcome;
      } while (drain.again);
      return { outcome, acknowledged };
    } finally {
      // Runs with the last `again` check, before any other call can join.
      drains.delete(sessionId);
    }
  })();
  return drain.promise;
}

/**
 * Send everything this account has queued on this device. Returns how many
 * commands the server saved.
 */
export async function drainAll(
  send: CommandSender,
  /** Read a workout as the signed-in account. Rejects if it is not theirs. */
  load: (sessionId: string) => Promise<SessionWithExercises>,
  userId: string | null
): Promise<number> {
  if (userId) {
    const unclaimed = await listUnclaimedWorkouts();
    await Promise.all(
      unclaimed.map(async (sessionId) => {
        const workout = await load(sessionId).catch(() => null);
        if (workout) await adoptServer(workout);
      })
    );
  }
  const queued = await listUnsyncedWorkouts(userId);
  const results = await Promise.all(
    queued.map(({ sessionId }) => drainOutbox(sessionId, send, userId))
  );
  return results.reduce((sum, { acknowledged }) => sum + acknowledged, 0);
}

async function sendAll(
  sessionId: string,
  send: CommandSender,
  userId: string | null
): Promise<DrainResult> {
  let acknowledged = 0;
  for (;;) {
    const entry = await beginAttempt(sessionId, userId);
    if (!entry) return { outcome: "settled", acknowledged };

    let revision: number;
    try {
      ({ revision } = await withTimeout((signal) =>
        send(
          {
            ...entry.envelope,
            ageMs: Math.max(0, Date.now() - entry.createdAt),
          },
          signal
        )
      ));
    } catch (error) {
      const failure = classifyFailure(error);
      if (failure.type === "blocked") {
        // The server checks a command's account first, so "not found" is final
        // for one that names it. Older versions did not: that workout may be
        // another account's, so wait for its owner to sign in.
        const hidden = failure.block.code === "WORKOUT_NOT_FOUND";
        if (hidden && !entry.envelope.accountId) {
          return { outcome: "signed-out", acknowledged };
        }
        await block(entry, failure.block);
        return { outcome: "settled", acknowledged };
      }
      if (failure.reason === "server") await recordServerFailure(entry);
      return {
        outcome: failure.reason === "signed-out" ? "signed-out" : "retry",
        acknowledged,
      };
    }
    await acknowledge(entry, revision);
    acknowledged += 1;
  }
}

async function withTimeout<T>(run: (signal: AbortSignal) => Promise<T>) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);
  try {
    return await run(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}

const RETRY_DELAYS_MS = [2_000, 5_000, 15_000, 30_000, 60_000];

export const retryDelay = (failures: number): number =>
  RETRY_DELAYS_MS[Math.min(failures, RETRY_DELAYS_MS.length) - 1];

export type SyncView =
  | { type: "idle" }
  | {
      type: "queued";
      count: number;
      /** "failing": the server keeps erroring, so giving up is offered. */
      reason: "offline" | "sending" | "retrying" | "signed-out" | "failing";
    }
  | { type: "blocked"; count: number; block: Block }
  | { type: "storage-error"; message: FailureKey };

/** Where sync stands. Derived on every read and never stored. */
export function deriveSyncView(input: {
  local: LocalWorkout | null;
  storageError: FailureKey | null;
  online: boolean;
  lastOutcome: DrainOutcome | null;
}): SyncView {
  const { local, storageError, online, lastOutcome } = input;
  if (storageError) return { type: "storage-error", message: storageError };
  const count = local?.queue.length ?? 0;
  if (!local || count === 0) return { type: "idle" };
  if (local.block) return { type: "blocked", count, block: local.block };

  const reason = isFailing(local)
    ? "failing"
    : !online
      ? "offline"
      : lastOutcome === "signed-out"
        ? "signed-out"
        : lastOutcome === "retry"
          ? "retrying"
          : "sending";
  return { type: "queued", count, reason };
}
