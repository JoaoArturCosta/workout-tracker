import { beforeEach, describe, expect, it, vi } from "vitest";

import { adoptServerSnapshot, deleteOfflineDb, getSnapshot, listOutbox, saveSnapshot } from "./db";
import type { OfflineWorkoutSnapshot } from "./models";
import { enqueueCommand } from "./outbox";
import { syncOutbox } from "./sync";

const sessionId = "220011b7-6a4f-42fa-bb28-abda47f42258";
const oldDevice = "49e69318-31d0-42bd-96f7-b767710065c2";
const newDevice = "2ed6289b-7aad-479b-84e3-f8f9b3fc063b";

const local: OfflineWorkoutSnapshot<string> = {
  sessionId,
  revision: 3,
  controllerEpoch: 1,
  controllerDeviceId: oldDevice,
  status: "Active",
  data: "local",
  updatedAt: 1,
};
const afterTakeover: OfflineWorkoutSnapshot<string> = {
  ...local,
  revision: 4,
  controllerEpoch: 2,
  controllerDeviceId: newDevice,
  data: "server",
};

const queueEnd = () =>
  enqueueCommand({
    envelope: {
      operationId: "8f75a333-d22e-41f0-afb5-00f2069cbe24",
      sessionId,
      deviceId: oldDevice,
      controllerEpoch: 1,
      expectedRevision: 3,
      command: { type: "End" },
    },
  });

/** The shape a tRPC client error has for a WorkoutCommandError. */
const rejection = (domainErrorCode: string) =>
  Object.assign(new Error("The Controlling device changed"), {
    data: { code: "CONFLICT", httpStatus: 409, domainErrorCode },
  });

beforeEach(async () => {
  await deleteOfflineDb();
});

describe("adopting the server snapshot", () => {
  it("stores the server version when nothing is stored", async () => {
    await expect(adoptServerSnapshot(local)).resolves.toEqual(local);
    await expect(getSnapshot(sessionId)).resolves.toEqual(local);
  });

  it("replaces an older local version, so a takeover gives this device the new epoch", async () => {
    await saveSnapshot(local);
    await expect(adoptServerSnapshot(afterTakeover)).resolves.toEqual(afterTakeover);
    await expect(getSnapshot(sessionId)).resolves.toEqual(afterTakeover);
  });

  it("keeps the local version when the server response is not newer", async () => {
    await saveSnapshot(afterTakeover);
    await expect(adoptServerSnapshot(local)).resolves.toEqual(afterTakeover);
  });

  it("never overwrites queued work", async () => {
    await saveSnapshot(local);
    await queueEnd();
    await expect(adoptServerSnapshot(afterTakeover)).resolves.toEqual(local);
    await expect(getSnapshot(sessionId)).resolves.toEqual(local);
  });
});

describe("a rejected command", () => {
  it.each(["STALE_CONTROLLER", "STALE_REVISION"])("stops at %s, keeps the outbox and does not retry", async (code) => {
    await saveSnapshot(local);
    await queueEnd();
    const send = vi.fn().mockRejectedValue(rejection(code));
    const sync = () => syncOutbox({ sessionId, send, sleep: async () => undefined });

    await expect(sync()).rejects.toMatchObject({ code });
    await expect(getSnapshot(sessionId)).resolves.toMatchObject({ status: "Sync-conflicted" });
    await expect(sync()).resolves.toMatchObject({ state: "sync-conflicted" });

    expect(send).toHaveBeenCalledOnce();
    await expect(listOutbox(sessionId)).resolves.toHaveLength(1);
  });
});
