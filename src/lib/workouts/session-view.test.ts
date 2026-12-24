import { describe, expect, it } from "vitest";

import {
  DEVICE_A,
  DEVICE_B,
  serverWorkout,
} from "@/lib/offline-workouts/fixtures";
import type { LocalWorkout, OutboxEntry } from "@/lib/offline-workouts/models";
import { toSnapshot } from "@/lib/offline-workouts/store";
import type { SyncView } from "@/lib/offline-workouts/sync";
import type { SessionWithExercises } from "@/lib/types";
import { deriveSessionView } from "./session-view";

const local = (
  workout: SessionWithExercises | null,
  queued = 0
): LocalWorkout => ({
  snapshot: workout && toSnapshot(workout),
  queue: Array.from({ length: queued }, () => ({}) as OutboxEntry),
  block: null,
  archived: false,
});
const queuedView: SyncView = { type: "queued", count: 1, reason: "offline" };
const blocked: SyncView = {
  type: "blocked",
  count: 1,
  block: { kind: "stale", code: "STALE_CONTROLLER", message: "" },
};

const view = (change: Partial<Parameters<typeof deriveSessionView>[0]>) =>
  deriveSessionView({
    server: serverWorkout(),
    serverError: null,
    local: local(serverWorkout()),
    sync: { type: "idle" },
    deviceId: DEVICE_A,
    auth: "authenticated",
    ...change,
  }).type;

const takenOver = serverWorkout({
  revision: 4,
  controllerEpoch: 2,
  controllerDeviceId: DEVICE_B,
});

describe("deriveSessionView", () => {
  it("lets only the controlling device edit", () => {
    expect(view({})).toBe("controlling");
    expect(view({ deviceId: DEVICE_B })).toBe("watching");
    const unowned = serverWorkout({ controllerDeviceId: null });
    expect(view({ server: unowned, local: local(unowned) })).toBe("watching");
  });

  it("gives the receiving device control after a handoff, without a reload", () => {
    const input = { deviceId: DEVICE_B, server: takenOver };
    // The new copy is read first and stored a moment later.
    expect(view(input)).toBe("watching");
    expect(view({ ...input, local: local(takenOver) })).toBe("controlling");
  });

  it("stops editing as soon as the server names another controller", () => {
    expect(view({ server: takenOver })).toBe("watching");
    expect(
      view({ server: takenOver, local: local(serverWorkout(), 1), sync: queuedView })
    ).toBe("watching");
  });

  it("keeps editing while the server is behind", () => {
    const ahead = serverWorkout({ revision: 5 });
    expect(view({ local: local(ahead) })).toBe("controlling");
  });

  it.each(["loading", "unauthenticated"] as const)(
    "keeps this device's workout usable offline while auth is %s",
    (auth) => {
      expect(view({ auth, server: undefined })).toBe("controlling");
    }
  );

  it("asks for a sign-in only when there is nothing of this device to show", () => {
    const input = { auth: "unauthenticated", server: undefined } as const;
    expect(view({ ...input, local: local(null) })).toBe("signed-out");
    expect(view({ ...input, local: local(takenOver) })).toBe("signed-out");
    const ended = serverWorkout({ status: "Completed" });
    expect(view({ ...input, local: local(ended) })).toBe("signed-out");
    expect(view({ ...input, local: local(ended, 1), sync: queuedView })).toBe("ending");
  });

  it("shows a conflict even when the server's workout ended", () => {
    const server = serverWorkout({ ...takenOver, status: "Partial" });
    const input = { local: local(serverWorkout(), 1), sync: blocked };
    expect(view({ ...input, server })).toBe("blocked");
    expect(view({ ...input, server: undefined })).toBe("blocked");
  });

  it("tells ended from still syncing", () => {
    const ended = serverWorkout({ status: "Partial" });
    expect(view({ local: local(ended, 1), sync: queuedView })).toBe("ending");
    expect(view({ local: local(ended) })).toBe("ended");
  });

  it("explains when there is nothing to show", () => {
    const input = { server: undefined, local: local(null) };
    expect(view(input)).toBe("loading");
    expect(view({ ...input, serverError: "noWorkoutHere" })).toBe("unavailable");
    expect(view({ local: null })).toBe("loading");
  });

  it("shows the server's copy read-only when local storage fails", () => {
    const sync: SyncView = { type: "storage-error", message: "storage" };
    expect(view({ local: null, sync })).toBe("watching");
    expect(view({ sync })).toBe("watching");
  });
});
