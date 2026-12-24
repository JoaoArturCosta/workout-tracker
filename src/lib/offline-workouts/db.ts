import {
  DBSchema,
  IDBPDatabase,
  IDBPTransaction,
  StoreNames,
  openDB,
} from "idb";
import type {
  DeviceRecord,
  OfflineWorkoutSnapshot,
  OutboxEntry,
  RecoveryArchive,
  SyncMetadata,
} from "./models";

export const OFFLINE_DB_NAME = "workout-tracker-offline";
export const OFFLINE_DB_VERSION = 1;

export interface OfflineSchema extends DBSchema {
  device: { key: "device"; value: DeviceRecord };
  snapshots: { key: string; value: OfflineWorkoutSnapshot };
  outbox: {
    key: string;
    value: OutboxEntry;
    indexes: {
      "by-session-sequence": [string, number];
      "by-session": string;
    };
  };
  syncMetadata: { key: string; value: SyncMetadata };
  /** Unused, but part of version 1. */
  timers: {
    key: string;
    value: { id: string; sessionId: string };
    indexes: { "by-session": string };
  };
  recovery: { key: string; value: RecoveryArchive };
}

export type OfflineTransaction = IDBPTransaction<
  OfflineSchema,
  Array<StoreNames<OfflineSchema>>,
  "readwrite"
>;

let connection: Promise<IDBPDatabase<OfflineSchema>> | undefined;

/** The connection for this tab. A lost or failed one is opened again. */
function getOfflineDb(): Promise<IDBPDatabase<OfflineSchema>> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(
      new Error("Offline workout storage is only available in a browser")
    );
  }
  if (connection) return connection;

  const opening = openDB<OfflineSchema>(OFFLINE_DB_NAME, OFFLINE_DB_VERSION, {
    upgrade(db) {
      db.createObjectStore("device");
      db.createObjectStore("snapshots", { keyPath: "sessionId" });
      const outbox = db.createObjectStore("outbox", { keyPath: "operationId" });
      outbox.createIndex("by-session-sequence", ["sessionId", "sequence"]);
      outbox.createIndex("by-session", "sessionId");
      db.createObjectStore("syncMetadata", { keyPath: "sessionId" });
      const timers = db.createObjectStore("timers", { keyPath: "id" });
      timers.createIndex("by-session", "sessionId");
      db.createObjectStore("recovery", { keyPath: "sessionId" });
    },
    terminated: () => forget(opening),
  });
  connection = opening;
  opening.catch(() => forget(opening));
  return opening;
}

function forget(lost: Promise<unknown>) {
  if (connection === lost) connection = undefined;
}

/**
 * Run one readwrite transaction. `run` may await only requests on `tx`:
 * anything else lets IndexedDB commit early. If it throws, nothing is saved.
 */
export async function transact<T>(
  stores: Array<StoreNames<OfflineSchema>>,
  run: (tx: OfflineTransaction) => Promise<T>
): Promise<T> {
  const tx = await begin(stores);
  try {
    const result = await run(tx);
    await tx.done;
    return result;
  } catch (error) {
    tx.done.catch(() => undefined);
    try {
      tx.abort();
    } catch {
      // Already finished or aborted by the failure itself.
    }
    throw error;
  }
}

async function begin(
  stores: Array<StoreNames<OfflineSchema>>
): Promise<OfflineTransaction> {
  const opened = getOfflineDb();
  const db = await opened;
  try {
    return db.transaction(stores, "readwrite");
  } catch {
    // iOS can drop the connection of a backgrounded app without telling it.
    // Nothing has started yet, so trying again on a new one is safe.
    forget(opened);
    return (await getOfflineDb()).transaction(stores, "readwrite");
  }
}

/** Delete all local offline data. Call only from an explicit user action. */
export async function deleteOfflineDb(): Promise<void> {
  const close = async () => {
    const open = connection;
    connection = undefined;
    if (open) (await open).close();
  };
  await close();
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(OFFLINE_DB_NAME);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    // Late work opened a connection meanwhile. The deletion waits for it.
    request.onblocked = () => void close();
  });
}

/** Read the stable device ID, creating it once per site-data partition. */
export async function getDeviceId(): Promise<string> {
  return transact(["device"], async (tx) => {
    const store = tx.objectStore("device");
    const existing = await store.get("device");
    if (existing) return existing.deviceId;
    const now = Date.now();
    const deviceId = crypto.randomUUID();
    await store.put(
      { id: "device", deviceId, createdAt: now, updatedAt: now },
      "device"
    );
    return deviceId;
  });
}
