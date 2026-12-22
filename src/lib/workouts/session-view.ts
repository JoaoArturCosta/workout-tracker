import type { SessionWithExercises } from "@/lib/types";
import type { LocalWorkout } from "@/lib/offline-workouts/models";
import type { SyncView } from "@/lib/offline-workouts/sync";
import { isEnded } from "./state-machine";

/** What the workout page shows. Only "controlling" may change the workout. */
export type SessionView =
  | { type: "loading" }
  | { type: "signed-out" }
  | { type: "unavailable"; message: string }
  | {
      type:
        | "controlling"
        /** Another device controls it, or none does. */
        | "watching"
        /** Ended on this device; the server doesn't know yet. */
        | "ending"
        /** The server refused a change made here. */
        | "blocked"
        | "ended";
      workout: SessionWithExercises;
      controllerDeviceId: string | null;
      controllerEpoch: number;
      revision: number;
    };

export function deriveSessionView(input: {
  /** Latest server read, if any. */
  server: SessionWithExercises | undefined;
  serverError: string | null;
  /** Null until this device's storage was read. */
  local: LocalWorkout | null;
  sync: SyncView;
  /** Null until read. */
  deviceId: string | null;
  auth: "loading" | "authenticated" | "unauthenticated";
}): SessionView {
  const { server, serverError, local, sync, deviceId, auth } = input;
  const storageFailed = sync.type === "storage-error";
  if ((!local || !deviceId) && !storageFailed) return { type: "loading" };

  const snapshot = local?.snapshot ?? null;
  const queued = (local?.queue.length ?? 0) > 0;
  // A workout this device is running stays usable without a connection, when
  // the sign-in state can't be confirmed either.
  const ownsLocalCopy =
    snapshot !== null &&
    (queued ||
      (snapshot.controllerDeviceId === deviceId &&
        !isEnded(snapshot.data.status)));
  if (!ownsLocalCopy) {
    if (auth === "loading") return { type: "loading" };
    if (auth === "unauthenticated") return { type: "signed-out" };
  }

  const serverIsNewer =
    server !== undefined &&
    (snapshot === null || (!queued && server.revision > snapshot.revision));
  const source = serverIsNewer ? { ...server, data: server } : snapshot;
  if (!source) {
    return serverError
      ? { type: "unavailable", message: serverError }
      : { type: "loading" };
  }
  const shown = {
    workout: source.data,
    controllerDeviceId: source.controllerDeviceId,
    controllerEpoch: source.controllerEpoch,
    revision: source.revision,
  };

  if (sync.type === "blocked") return { type: "blocked", ...shown };
  if (isEnded(source.data.status)) {
    return { type: queued ? "ending" : "ended", ...shown };
  }
  const controlling =
    // A newer server copy is about to be stored; until then edits would be
    // based on the old one.
    source === snapshot &&
    !storageFailed &&
    snapshot.controllerDeviceId === deviceId &&
    (server?.controllerEpoch ?? 0) <= snapshot.controllerEpoch;
  return { type: controlling ? "controlling" : "watching", ...shown };
}
