/**
 * Records the offline workout store keeps in IndexedDB (version 1).
 *
 * Phones hold records written by older versions, and an old tab can keep
 * writing them after a deploy, so every change here must stay additive and
 * old values must stay readable.
 */
import type { SessionWithExercises } from "@/lib/types";
import type { CommandEnvelope, WorkoutStatus } from "@/lib/workouts/contracts";

export interface DeviceRecord {
  /** The single stable identity used by controller writes. */
  id: "device";
  deviceId: string;
  createdAt: number;
  updatedAt: number;
}

/**
 * One workout as this device sees it: the server's copy with every queued
 * command already applied. `revision`, `controllerEpoch` and
 * `controllerDeviceId` here are the authority; the copies inside `data` are
 * only as fresh as the last server read.
 */
export interface OfflineWorkoutSnapshot {
  sessionId: string;
  /** Last revision the server acknowledged. */
  revision: number;
  controllerEpoch: number;
  controllerDeviceId: string | null;
  /** Older versions also stored "Sync-pending" and "Sync-conflicted". */
  status: WorkoutStatus | "Sync-pending" | "Sync-conflicted";
  data: SessionWithExercises;
  /**
   * Set by versions whose acknowledgements never touch `data`. Without it, a
   * queue may hold commands that `data` no longer shows.
   */
  chained?: true;
  updatedAt: number;
}

export interface OutboxEntry {
  /** IndexedDB key. Equal to operationId so retries are idempotent. */
  operationId: string;
  sessionId: string;
  controllerEpoch: number;
  controllerDeviceId: string;
  /** Older versions stored a different value here; read the envelope's. */
  expectedRevision: number;
  envelope: CommandEnvelope;
  sequence: number;
  createdAt: number;
  attempts: number;
  lastAttemptAt?: number;
  /** Attempts the server answered with an error of its own (5xx). */
  serverFailures?: number;
}

/**
 * Written only when the server refuses a command. Older versions also stored
 * their transient sync states here; those are ignored.
 */
export interface SyncMetadata {
  sessionId: string;
  state: "sync-conflicted" | "online" | "offline" | "syncing" | "sync-pending";
  lastAcknowledgedRevision: number;
  errorCode?: string;
  errorMessage?: string;
  operationId?: string;
  updatedAt: number;
}

export interface RecoveryCopy {
  archivedAt: number;
  reason: string;
  snapshot: OfflineWorkoutSnapshot | null;
  outbox: OutboxEntry[];
}

/** Everything given up for the server version of one workout. */
export interface RecoveryArchive extends RecoveryCopy {
  sessionId: string;
  /** Copies from later conflicts on the same workout, oldest first. */
  later?: RecoveryCopy[];
  exportText: string;
}

/** Why the server refuses the first queued command. */
export interface Block {
  /** "stale": another device or a newer revision won. "rejected": invalid. */
  kind: "stale" | "rejected";
  code: string;
  message: string;
}

/** One consistent read of everything stored for a workout. */
export interface LocalWorkout {
  snapshot: OfflineWorkoutSnapshot | null;
  /** Commands the server has not acknowledged, in order. */
  queue: OutboxEntry[];
  block: Block | null;
  /** A copy given up in an earlier conflict is kept and can be exported. */
  archived: boolean;
}
