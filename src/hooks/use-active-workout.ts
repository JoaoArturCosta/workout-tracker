import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getSession } from "@/lib/session-client";

import { useAccount } from "@/hooks/use-account";
import { useCommandSender } from "@/hooks/use-command-sender";
import { useOnline } from "@/hooks/use-online";
import { useReportFailure, useShowFailure } from "@/hooks/use-report-failure";
import { blockKey, failureKey, type FailureKey, type FailureOverrides } from "@/lib/i18n/failure-key";
import { LocalWorkoutError } from "@/lib/offline-workouts/local-error";
import type { LocalWorkout } from "@/lib/offline-workouts/models";
import {
  adoptServer,
  ANY_ACCOUNT,
  enqueue,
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
import { onOtherTabChange, onOwnTabChange } from "@/lib/offline-workouts/tabs";
import { api } from "@/lib/trpc";
import type { SessionWithExercises } from "@/lib/types";
import type { WorkoutCommand } from "@/lib/workouts/contracts";
import { refreshWorkoutReads } from "@/lib/workouts/refresh";
import { isEnded } from "@/lib/workouts/state-machine";

const WATCH_INTERVAL_MS = 5_000;

const READ_ERRORS: FailureOverrides = {
  BAD_REQUEST: "notAWorkout",
  NOT_FOUND: "noWorkoutHere",
};

/** For work on this device's storage, whose own errors have no code. */
const STORAGE = { fallback: "storage" } as const;

/** The same, where a request can fail too and has the fallback. */
const onDevice = <T>(work: Promise<T>) =>
  work.catch((error: unknown) => {
    throw new LocalWorkoutError("STORAGE", String(error));
  });

export interface ActiveWorkout {
  /** Latest server read, if any. */
  server: SessionWithExercises | undefined;
  serverError: FailureKey | null;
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
  const { userId, known: accountKnown } = useAccount();
  const online = useOnline();
  const report = useReportFailure();
  const showFailure = useShowFailure();
  const [local, setLocal] = useState<LocalWorkout | null>(null);
  const [storageError, setStorageError] = useState<FailureKey | null>(null);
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
  // A read made just before the account changed can still be here.
  const server =
    authenticated && query.data?.userId !== userId ? undefined : query.data;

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
        refreshWorkoutReads(utils);
      }
    } catch (error) {
      setStorageError(failureKey(error, STORAGE));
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

  // Store each server read, then show what is stored. Until the account is
  // known, what is stored could be someone else's.
  useEffect(() => {
    if (!accountKnown) return;
    const show = async () => {
      const claimed = server ? await adoptServer(server) : false;
      await reload();
      if (claimed) void drainRef.current();
    };
    show().catch((error) => setStorageError(failureKey(error, STORAGE)));
  }, [accountKnown, reload, server]);

  // Another tab changed the stored workout, and sends its own changes.
  useEffect(() => {
    if (!accountKnown) return;
    return onOtherTabChange((changedId) => {
      if (changedId !== sessionId) return;
      reload()
        .then(({ snapshot }) => {
          // Given up there, because the server no longer has it.
          if (!snapshot) void utils.session.getById.reset({ sessionId });
        })
        .catch((error) => setStorageError(failureKey(error, STORAGE)));
    });
  }, [accountKnown, reload, sessionId, utils]);

  // A page that closed still sends the change it was saving, and only that page
  // hears the answer. This one may have found nothing to send, so it reads again.
  useEffect(() => {
    if (!accountKnown) return;
    return onOwnTabChange((changedId) => {
      if (changedId !== sessionId) return;
      reload().catch((error) => setStorageError(failureKey(error, STORAGE)));
    });
  }, [accountKnown, reload, sessionId]);

  // Send on open and after signing in; then when a connection is likely back.
  useEffect(() => {
    if (accountKnown) void drain();
  }, [accountKnown, authenticated, drain]);
  useEffect(() => {
    if (!accountKnown) return;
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
  }, [accountKnown, drain]);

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
        report(error, STORAGE);
        return false;
      }
      void drain();
      return true;
    },
    [deviceId, drain, refresh, reload, report, sessionId, userId]
  );

  const takeServerVersion = useCallback(async () => {
    const latest = await utils.client.session.getById
      .query({ sessionId })
      .catch(async (error: { data?: { httpStatus?: number } }) => {
        if (error.data?.httpStatus !== 404) throw error;
        // For another account's workout this only means "not yours". Ask who
        // is signed in now; another tab may have changed it.
        const session = await getSession();
        const { snapshot } = await onDevice(
          readLocalWorkout(sessionId, ANY_ACCOUNT)
        );
        const owner = snapshot?.data.userId;
        if (owner && owner === session?.user.id) return null;
        throw new LocalWorkoutError(
          "WRONG_ACCOUNT",
          "Sign in with the account that started this workout"
        );
      });
    await onDevice(resolveWithServer(sessionId, latest));
    if (latest) utils.session.getById.setData({ sessionId }, latest);
    else void utils.session.getById.reset({ sessionId });
    refreshWorkoutReads(utils);
    await onDevice(reload());
    return latest !== null;
  }, [reload, sessionId, utils]);

  const sync = deriveSyncView({ local, storageError, online, lastOutcome });
  const blocked = sync.type === "blocked" ? blockKey(sync.block) : null;
  useEffect(() => {
    if (blocked) showFailure(blocked, { id: `blocked-${sessionId}` });
  }, [blocked, sessionId, showFailure]);

  // Kept per error, because an unknown one is logged.
  const readError = useMemo(
    () =>
      query.error && failureKey(query.error, { overrides: READ_ERRORS }),
    [query.error]
  );

  return {
    server,
    serverError:
      readError ?? (query.fetchStatus === "paused" ? "offline" : null),
    local,
    sync,
    change,
    refresh,
    takeServerVersion,
  };
}
