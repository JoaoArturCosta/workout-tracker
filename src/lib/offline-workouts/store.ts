import type { SessionWithExercises } from "@/lib/types";
import type { WorkoutCommand } from "@/lib/workouts/contracts";
import { transact, type OfflineTransaction } from "./db";
import { LocalWorkoutError } from "./local-error";
import type {
  Block,
  LocalWorkout,
  OfflineWorkoutSnapshot,
  OutboxEntry,
  RecoveryArchive,
  RecoveryCopy,
  SyncMetadata,
} from "./models";
import { applyToWorkout } from "./optimistic";
import { announceChange } from "./tabs";

/**
 * Every state change of a stored workout. Each function is one transaction,
 * so what it checks is still true when it writes, across tabs too.
 */

/** Server errors in a row before the athlete may give up on a command. */
export const FAILING_AFTER = 8;

const WORKOUT_STORES: Parameters<typeof transact>[0] = [
  "snapshots",
  "outbox",
  "syncMetadata",
  "recovery",
];

export interface StoredWorkout {
  sessionId: string;
  /** Null in records that have none. */
  name: string | null;
}

/** The server keeps failing on the first command without refusing it. */
export const isFailing = ({ queue }: LocalWorkout): boolean =>
  (queue[0]?.serverFailures ?? 0) >= FAILING_AFTER;

export const toSnapshot = (
  server: SessionWithExercises
): OfflineWorkoutSnapshot => ({
  sessionId: server.id,
  revision: server.revision,
  controllerEpoch: server.controllerEpoch,
  controllerDeviceId: server.controllerDeviceId,
  status: server.status,
  data: server,
  chained: true,
  updatedAt: Date.now(),
});

function readBlock(
  snapshot: OfflineWorkoutSnapshot | undefined,
  metadata: SyncMetadata | undefined,
  queue: OutboxEntry[]
): Block | null {
  // Only a queued command can be refused; anything else is a leftover.
  if (queue.length === 0) return null;
  const refused =
    metadata?.state === "sync-conflicted" &&
    (!metadata.operationId || metadata.operationId === queue[0].operationId);
  if (!refused && snapshot?.status !== "Sync-conflicted") return null;
  const code = (refused && metadata.errorCode) || "STALE_REVISION";
  return {
    kind: code.startsWith("STALE_") ? "stale" : "rejected",
    code,
    message:
      (refused && metadata.errorMessage) || "The server rejected a change",
  };
}

async function read(
  tx: OfflineTransaction,
  sessionId: string
): Promise<LocalWorkout> {
  const [snapshot, metadata, queue, archived] = await Promise.all([
    tx.objectStore("snapshots").get(sessionId),
    tx.objectStore("syncMetadata").get(sessionId),
    tx.objectStore("outbox").index("by-session").getAll(sessionId),
    tx.objectStore("recovery").getKey(sessionId),
  ]);
  queue.sort((left, right) => left.sequence - right.sequence);
  return {
    snapshot: snapshot ?? null,
    queue,
    block: readBlock(snapshot, metadata, queue),
    archived: archived !== undefined,
  };
}

/** Run one change of a stored workout, then tell the other tabs. */
async function change(
  sessionId: string,
  run: (tx: OfflineTransaction) => Promise<unknown>
): Promise<void> {
  await transact(WORKOUT_STORES, run);
  announceChange(sessionId);
}

type Stored = OfflineWorkoutSnapshot | null | undefined;

/** Null for copies from older versions, until `adoptServer` claims them. */
const ownerOf = (snapshot: Stored): string | null =>
  snapshot?.data?.userId ?? null;

/** For checks that must see every stored workout. Never show the result. */
export const ANY_ACCOUNT = "any-account";

/**
 * Whether the account may not use the stored workout: it belongs to another
 * one, or nobody has claimed it yet. Without an account, all of them are.
 */
const isForeign = (snapshot: Stored, userId: string | null): boolean =>
  userId !== ANY_ACCOUNT && (!userId || ownerOf(snapshot) !== userId);

/** A foreign workout reads as absent. It stays stored for its owner. */
export function readLocalWorkout(
  sessionId: string,
  userId: string | null
): Promise<LocalWorkout> {
  return transact(WORKOUT_STORES, async (tx) => {
    const local = await read(tx, sessionId);
    // After giving up a workout the server lost, only its archive is left.
    const stored =
      local.snapshot ??
      (await tx.objectStore("recovery").get(sessionId))?.snapshot;
    return isForeign(stored, userId)
      ? { snapshot: null, queue: [], block: null, archived: false }
      : local;
  });
}

const listQueued = () =>
  transact(WORKOUT_STORES, async (tx) => {
    const entries = await tx.objectStore("outbox").getAll();
    const sessionIds = [...new Set(entries.map((entry) => entry.sessionId))];
    const snapshots = await Promise.all(
      sessionIds.map((id) => tx.objectStore("snapshots").get(id))
    );
    return sessionIds.map((sessionId, index) => ({
      sessionId,
      snapshot: snapshots[index],
    }));
  });

const ownerOfEntries = (entries: OutboxEntry[]): string | null =>
  entries.find(({ envelope }) => envelope?.accountId)?.envelope.accountId ?? null;

const ownerOfArchive = (archive: RecoveryArchive): string | null => {
  for (const { snapshot, outbox } of [archive, ...(archive.later ?? [])]) {
    const owner = ownerOf(snapshot) ?? ownerOfEntries(outbox);
    if (owner) return owner;
  }
  return null;
};

/**
 * Removes everything stored of one account, unsynced work included, because the account
 * was deleted. Rows that do not say whose they are go with the workout they belong to. A
 * workout that nobody claimed stays: it can be someone else's.
 */
export async function removeWorkoutsOf(userId: string): Promise<void> {
  const removed = await transact([...WORKOUT_STORES, "timers"], async (tx) => {
    const [snapshots, entries, archives, metadata, timers] = await Promise.all([
      tx.objectStore("snapshots").getAll(),
      tx.objectStore("outbox").getAll(),
      tx.objectStore("recovery").getAll(),
      tx.objectStore("syncMetadata").getAll(),
      tx.objectStore("timers").getAll(),
    ]);
    const owners = new Map<string, string>();
    const claim = (sessionId: string, owner: string | null) => {
      if (owner && !owners.has(sessionId)) owners.set(sessionId, owner);
    };
    for (const snapshot of snapshots) claim(snapshot.sessionId, ownerOf(snapshot));
    for (const entry of entries) claim(entry.sessionId, ownerOfEntries([entry]));
    for (const archive of archives) claim(archive.sessionId, ownerOfArchive(archive));
    const theirs = ({ sessionId }: { sessionId: string }) =>
      owners.get(sessionId) === userId;

    await Promise.all([
      ...snapshots
        .filter(theirs)
        .map(({ sessionId }) => tx.objectStore("snapshots").delete(sessionId)),
      ...entries
        .filter(theirs)
        .map(({ operationId }) => tx.objectStore("outbox").delete(operationId)),
      ...archives
        .filter(theirs)
        .map(({ sessionId }) => tx.objectStore("recovery").delete(sessionId)),
      ...metadata
        .filter(theirs)
        .map(({ sessionId }) => tx.objectStore("syncMetadata").delete(sessionId)),
      ...timers.filter(theirs).map(({ id }) => tx.objectStore("timers").delete(id)),
    ]);
    return [...owners.keys()].filter((sessionId) => theirs({ sessionId }));
  });
  removed.forEach(announceChange);
}

/** This account's workouts with commands the server has not acknowledged. */
export async function listUnsyncedWorkouts(
  userId: string | null
): Promise<StoredWorkout[]> {
  return (await listQueued())
    .filter(({ snapshot }) => !isForeign(snapshot, userId))
    .map(({ sessionId, snapshot }) => ({
      sessionId,
      name: snapshot?.data?.templateName ?? null,
    }));
}

/**
 * Workouts no account has claimed yet that are still needed: they are Active
 * or have queued commands.
 */
export async function listUnclaimedWorkouts(): Promise<string[]> {
  const queued = await listQueued();
  const snapshots = await transact(WORKOUT_STORES, (tx) =>
    tx.objectStore("snapshots").getAll()
  );
  const active = snapshots
    .filter(({ data }) => data?.status === "Active")
    .map((snapshot) => ({ sessionId: snapshot.sessionId, snapshot }));
  const unclaimed = [...queued, ...active].filter(
    ({ snapshot }) => !ownerOf(snapshot)
  );
  return [...new Set(unclaimed.map(({ sessionId }) => sessionId))];
}

/**
 * The Active workout this device controls, as last stored here. Only a guess
 * at the server's: ask that first when it can be reached.
 */
export async function findStoredActiveWorkout(
  userId: string | null,
  deviceId: string
): Promise<StoredWorkout | null> {
  const snapshots = await transact(WORKOUT_STORES, (tx) =>
    tx.objectStore("snapshots").getAll()
  );
  const startOf = ({ data }: OfflineWorkoutSnapshot) =>
    new Date(data.startTime).getTime();
  const [newest] = snapshots
    .filter(
      (snapshot) =>
        !isForeign(snapshot, userId) &&
        snapshot.data?.status === "Active" &&
        snapshot.controllerDeviceId === deviceId
    )
    .sort((left, right) => startOf(right) - startOf(left));
  if (!newest) return null;
  return {
    sessionId: newest.sessionId,
    name: newest.data.templateName ?? null,
  };
}

/**
 * The server named the account's one Active workout, or none. Drop stored
 * copies of others that still look Active: they ended elsewhere, and sets
 * logged in them would be refused. Queued work and newer copies stay.
 */
export async function dropReplacedWorkouts(
  userId: string,
  activeId: string | null,
  /** When the server answered. */
  asOf: number
): Promise<void> {
  const dropped = await transact(WORKOUT_STORES, async (tx) => {
    const snapshots = await tx.objectStore("snapshots").getAll();
    const outbox = tx.objectStore("outbox").index("by-session");
    const sessionIds: string[] = [];
    for (const snapshot of snapshots) {
      const { sessionId } = snapshot;
      const replaced =
        ownerOf(snapshot) === userId &&
        snapshot.data?.status === "Active" &&
        sessionId !== activeId &&
        snapshot.updatedAt < asOf;
      if (!replaced || (await outbox.count(sessionId)) > 0) continue;
      await tx.objectStore("snapshots").delete(sessionId);
      sessionIds.push(sessionId);
    }
    return sessionIds;
  });
  dropped.forEach(announceChange);
}

/**
 * Apply a command to the stored workout and queue it. Throws, saving nothing,
 * when this device may not make the change.
 */
export function enqueue(
  sessionId: string,
  deviceId: string,
  command: WorkoutCommand,
  now = new Date()
): Promise<void> {
  return change(sessionId, async (tx) => {
    const { snapshot, queue, block } = await read(tx, sessionId);
    if (!snapshot) {
      throw new LocalWorkoutError("NOT_LOADED", "The workout has not loaded");
    }
    if (block) {
      throw new LocalWorkoutError(
        "BLOCKED",
        "This workout is read-only until sync resolves"
      );
    }
    if (snapshot.controllerDeviceId !== deviceId) {
      throw new LocalWorkoutError(
        "NOT_CONTROLLING",
        "Another device controls this workout"
      );
    }

    const data = applyToWorkout(snapshot.data, command, now);
    const tail = queue.at(-1);
    const expectedRevision = tail
      ? tail.envelope.expectedRevision + 1
      : snapshot.revision;
    const operationId = crypto.randomUUID();
    await Promise.all([
      tx.objectStore("outbox").put({
        operationId,
        sessionId,
        controllerEpoch: snapshot.controllerEpoch,
        controllerDeviceId: deviceId,
        expectedRevision,
        envelope: {
          operationId,
          sessionId,
          deviceId,
          controllerEpoch: snapshot.controllerEpoch,
          expectedRevision,
          command,
          accountId: snapshot.data.userId,
        },
        sequence: tail ? tail.sequence + 1 : 0,
        createdAt: now.getTime(),
        attempts: 0,
      }),
      tx.objectStore("snapshots").put({
        ...snapshot,
        status: data.status,
        data,
        updatedAt: now.getTime(),
      }),
    ]);
  });
}

/** Take the first queued command for one send, or null if none may be sent. */
export function beginAttempt(
  sessionId: string,
  userId: string | null
): Promise<OutboxEntry | null> {
  return transact(WORKOUT_STORES, async (tx) => {
    const { snapshot, queue, block } = await read(tx, sessionId);
    if (block || queue.length === 0 || isForeign(snapshot, userId)) return null;
    const entry = {
      ...queue[0],
      attempts: queue[0].attempts + 1,
      lastAttemptAt: Date.now(),
    };
    await tx.objectStore("outbox").put(entry);
    return entry;
  });
}

/**
 * Run `write` only while the command is still first in its queue. Another tab
 * may have settled it already, or the athlete chose the server version.
 */
function settleHead(
  entry: OutboxEntry,
  write: (tx: OfflineTransaction, local: LocalWorkout) => Promise<unknown>
): Promise<void> {
  return change(entry.sessionId, async (tx) => {
    const local = await read(tx, entry.sessionId);
    if (local.queue[0]?.operationId === entry.operationId) {
      await write(tx, local);
    }
  });
}

/**
 * The server saved the command. The stored workout already shows it, and may
 * show later commands too, so only the revision moves.
 */
export function acknowledge(entry: OutboxEntry, revision: number) {
  return settleHead(entry, async (tx, { snapshot }) => {
    await tx.objectStore("outbox").delete(entry.operationId);
    if (snapshot) {
      await tx.objectStore("snapshots").put({ ...snapshot, revision });
    }
  });
}

/** The server refused the command. Keep everything until it is resolved. */
export function block(entry: OutboxEntry, reason: Block) {
  return settleHead(entry, (tx, { snapshot }) =>
    tx.objectStore("syncMetadata").put({
      sessionId: entry.sessionId,
      state: "sync-conflicted",
      lastAcknowledgedRevision: snapshot?.revision ?? 0,
      errorCode: reason.code,
      errorMessage: reason.message,
      operationId: entry.operationId,
      updatedAt: Date.now(),
    })
  );
}

export function recordServerFailure(entry: OutboxEntry) {
  return settleHead(entry, (tx, { queue }) =>
    tx.objectStore("outbox").put({
      ...queue[0],
      serverFailures: (queue[0].serverFailures ?? 0) + 1,
    })
  );
}

/**
 * Store a server read, unless local work or a newer read is there already.
 * The server returns a workout only to its owner, so a read also claims a copy
 * that has none. True if it did.
 */
export async function adoptServer(
  server: SessionWithExercises
): Promise<boolean> {
  const { claimed, changed } = await transact(WORKOUT_STORES, async (tx) => {
    const { snapshot, queue } = await read(tx, server.id);
    if (queue.length > 0 || (snapshot && snapshot.revision > server.revision)) {
      if (ownerOf(snapshot)) return { claimed: false, changed: false };
      const copy = snapshot ?? { ...toSnapshot(server), chained: undefined };
      await tx.objectStore("snapshots").put({
        ...copy,
        data: { ...(copy.data ?? server), userId: server.userId },
      });
      return { claimed: true, changed: true };
    }
    await Promise.all([
      tx.objectStore("snapshots").put(toSnapshot(server)),
      tx.objectStore("syncMetadata").delete(server.id),
    ]);
    return { claimed: false, changed: snapshot?.revision !== server.revision };
  });
  if (changed) announceChange(server.id);
  return claimed;
}

/**
 * Give up the local copy for the server's, or for nothing when the server no
 * longer has the workout. The archive is written in the same transaction, so
 * local work is never cleared without it.
 */
export function resolveWithServer(
  sessionId: string,
  server: SessionWithExercises | null
): Promise<void> {
  return change(sessionId, async (tx) => {
    const local = await read(tx, sessionId);
    if (!local.block && !isFailing(local)) {
      // Resolved in another tab, or the server accepted the command after all.
      return;
    }
    const copy = toCopy(local);
    const existing = await tx.objectStore("recovery").get(sessionId);
    const archive: RecoveryArchive = existing
      ? { ...existing, later: [...(existing.later ?? []), copy] }
      : { sessionId, ...copy, exportText: "" };
    archive.exportText = formatExport(sessionId, archiveCopies(archive));

    const snapshots = tx.objectStore("snapshots");
    await Promise.all([
      tx.objectStore("recovery").put(archive),
      ...local.queue.map((entry) =>
        tx.objectStore("outbox").delete(entry.operationId)
      ),
      tx.objectStore("syncMetadata").delete(sessionId),
      server ? snapshots.put(toSnapshot(server)) : snapshots.delete(sessionId),
    ]);
  });
}

/** The live local copy and every archived one, as text. Changes nothing. */
export function exportLocalWorkout(sessionId: string): Promise<string> {
  return transact(WORKOUT_STORES, async (tx) => {
    const local = await read(tx, sessionId);
    const archive = await tx.objectStore("recovery").get(sessionId);
    // Without queued changes the live copy is just the server's.
    const live = archive && local.queue.length === 0 ? [] : [toCopy(local)];
    return formatExport(sessionId, [
      ...live,
      ...(archive ? archiveCopies(archive) : []),
    ]);
  });
}

const toCopy = (local: LocalWorkout): RecoveryCopy => ({
  archivedAt: Date.now(),
  reason: local.block
    ? `${local.block.code}: ${local.block.message}`
    : isFailing(local)
      ? "server-failing"
      : "not synced yet",
  snapshot: local.snapshot,
  outbox: local.queue,
});

const archiveCopies = ({
  archivedAt,
  reason,
  snapshot,
  outbox,
  later = [],
}: RecoveryArchive): RecoveryCopy[] => [
  { archivedAt, reason, snapshot, outbox },
  ...later,
];

function formatExport(sessionId: string, copies: RecoveryCopy[]): string {
  return copies
    .map(({ archivedAt, reason, snapshot, outbox }) =>
      [
        "Workout recovery archive",
        `Session: ${sessionId}`,
        `Archived: ${new Date(archivedAt).toISOString()}`,
        `Reason: ${reason}`,
        `Local status: ${snapshot?.status ?? "unknown"}`,
        `Local revision: ${snapshot?.revision ?? "unknown"}`,
        `Controller epoch: ${snapshot?.controllerEpoch ?? "unknown"}`,
        `Queued actions: ${outbox.length}`,
        "",
        "Actions:",
        ...outbox.map(
          ({ envelope, sequence }, index) =>
            `${index + 1}. ${envelope.command.type} (operation ${envelope.operationId}, expected revision ${envelope.expectedRevision}, sequence ${sequence})\n   command: ${JSON.stringify(envelope.command)}`
        ),
        "",
        "Snapshot data:",
        JSON.stringify(snapshot?.data ?? null, null, 2),
      ].join("\n")
    )
    .join("\n\n----------------------------------------\n\n");
}
