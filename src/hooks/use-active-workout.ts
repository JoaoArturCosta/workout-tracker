"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { useAccountId } from "@/hooks/use-account-id";
import { useCommandSender } from "@/hooks/use-command-sender";
import { useOnline } from "@/hooks/use-online";
import type { LocalWorkout } from "@/lib/offline-workouts/models";
import {
  adoptServer,
  enqueue,
  isOwnedBy,
  readLocalWorkout,
  resolveWithServer,
} from "@/lib/offline-workouts/store";
import {
  deriveSyncView,
  drainOutbox,
  retryDelay,
  type DrainOutcome,
  type SyncView,
} from "@/lib/offline-workouts/sync";
import { api } from "@/lib/trpc";
import type { SessionWithExercises } from "@/lib/types";
import type { WorkoutCommand } from "@/lib/workouts/contracts";
import { isEnded } from "@/lib/workouts/state-machine";

const WATCH_INTERVAL_MS = 5_000;

const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : "Unable to use offline storage";

export interface ActiveWorkout {
  /** Latest server read, if any. */
  server: SessionWithExercises | undefined;
  serverError: string | null;
  /** Null until this device's storage was read. */
  local: LocalWorkout | null;
  sync: SyncView;
  /** Save a change here and send it. False, with a toast, if not allowed. */
  change: (command: WorkoutCommand) => Promise<boolean>;
  /** Read the server now and store its copy. */
  refresh: () => Promise<void>;
  /** Archive the local copy and use the server's. False if it has none. */
  takeServerVersion: () => Promise<boolean>;
}

/** This device's copy of a workout, kept in sync with the server. */
export function useActiveWorkout({
  sessionId,
  deviceId,
  authenticated,
}: {
  sessionId: string;
  deviceId: string | null;
  authenticated: boolean;
}): ActiveWorkout {
  const utils = api.useUtils();
  const send = useCommandSender();
  const userId = useAccountId();
  const online = useOnline();
  const [local, setLocal] = useState<LocalWorkout | null>(null);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [lastOutcome, setLastOutcome] = useState<DrainOutcome | null>(null);
  const reads = useRef(0);
  const failures = useRef(0);
  const retryTimer = useRef<number | undefined>(undefined);
  const open = useRef(true);

  const query = api.session.getById.useQuery(
    { sessionId },
    {
      enabled: authenticated || !!local?.snapshot,
      refetchOnWindowFocus: "always",
      // Follow a workout that another device is changing.
      refetchInterval: ({ state: { data } }) =>
        data?.status === "Active" && data.controllerDeviceId !== deviceId
          ? WATCH_INTERVAL_MS
          : false,
    }
  );
  const server = query.data;

  /** Reads may finish out of order; only the latest one counts. */
  const reload = useCallback(async () => {
    const read = ++reads.current;
    const next = await readLocalWorkout(sessionId, userId);
    if (read === reads.current) {
      setLocal(next);
      setStorageError(null);
    }
    return next;
  }, [sessionId, userId]);

  const drain = useCallback(async () => {
    window.clearTimeout(retryTimer.current);
    let outcome: DrainOutcome;
    try {
      const result = await drainOutbox(sessionId, send, userId);
      outcome = result.outcome;
      const { snapshot, queue, block } = await reload();
      const allSaved = result.acknowledged > 0 && queue.length === 0;
      if (allSaved || block) {
        void utils.session.getById.invalidate({ sessionId });
      }
      if (allSaved && snapshot && isEnded(snapshot.data.status)) {
        void utils.session.getCurrent.invalidate();
        void utils.session.getHistory.invalidate();
      }
    } catch (error) {
      setStorageError(messageOf(error));
      outcome = "retry";
    }
    setLastOutcome(outcome);
    failures.current = outcome === "retry" ? failures.current + 1 : 0;
    // Drains can overlap up to here, so replace the other one's timer.
    window.clearTimeout(retryTimer.current);
    if (outcome === "retry" && open.current) {
      retryTimer.current = window.setTimeout(
        () => void drainRef.current(),
        retryDelay(failures.current)
      );
    }
  }, [reload, send, sessionId, userId, utils]);
  const drainRef = useRef(drain);
  useEffect(() => { drainRef.current = drain; }, [drain]);

  // A send can finish after the page closed; it must not schedule another.
  useEffect(() => {
    open.current = true;
    return () => { open.current = false; };
  }, []);

  // Store each server read, then show what is stored.
  useEffect(() => {
    const stored = server ? adoptServer(server) : Promise.resolve();
    stored.then(reload).catch((error) => setStorageError(messageOf(error)));
  }, [reload, server]);

  // Send on open and after signing in; then when a connection is likely back.
  useEffect(() => { void drain(); }, [authenticated, drain]);
  useEffect(() => {
    const retryNow = () => {
      if (document.visibilityState === "visible") void drain();
    };
    window.addEventListener("online", retryNow);
    document.addEventListener("visibilitychange", retryNow);
    return () => {
      window.removeEventListener("online", retryNow);
      document.removeEventListener("visibilitychange", retryNow);
      window.clearTimeout(retryTimer.current);
    };
  }, [drain]);

  const refresh = useCallback(async () => {
    const latest = await utils.client.session.getById.query({ sessionId });
    await adoptServer(latest);
    utils.session.getById.setData({ sessionId }, latest);
    await reload();
  }, [reload, sessionId, utils]);

  const change = useCallback(
    async (command: WorkoutCommand) => {
      if (!deviceId) return false;
      try {
        const before = await readLocalWorkout(sessionId, userId);
        const mayMissChanges =
          before.queue.length > 0 && !before.snapshot?.chained;
        if (mayMissChanges && navigator.onLine) {
          // Queued by an older version, whose copy may have lost some of its
          // own changes. The server's copy has them all.
          await drain();
          await refresh().catch(() => undefined);
        }
        await enqueue(sessionId, deviceId, command);
        await reload();
      } catch (error) {
        toast.error(messageOf(error));
        return false;
      }
      void drain();
      return true;
    },
    [deviceId, drain, refresh, reload, sessionId, userId]
  );

  const takeServerVersion = useCallback(async () => {
    const owned = isOwnedBy(await readLocalWorkout(sessionId, null), userId);
    const latest = await utils.client.session.getById
      .query({ sessionId })
      .catch((error: { data?: { httpStatus?: number } }) => {
        // For another account's workout this only means "not yours".
        if (error.data?.httpStatus === 404 && owned) return null;
        throw error;
      });
    await resolveWithServer(sessionId, latest);
    if (latest) utils.session.getById.setData({ sessionId }, latest);
    void utils.session.getCurrent.invalidate();
    void utils.session.getHistory.invalidate();
    await reload();
    return latest !== null;
  }, [reload, sessionId, userId, utils]);

  const sync = deriveSyncView({ local, storageError, online, lastOutcome });
  const blocked = sync.type === "blocked";
  const blockMessage = blocked ? sync.block.message : null;
  useEffect(() => {
    if (blockMessage) toast.error(blockMessage, { id: `blocked-${sessionId}` });
  }, [blockMessage, sessionId]);

  return {
    server,
    serverError:
      query.error?.message ??
      (query.fetchStatus === "paused" ? "You are offline" : null),
    local,
    sync,
    change,
    refresh,
    takeServerVersion,
  };
}
