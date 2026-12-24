import { beforeEach, describe, expect, it } from "vitest";

import type { SessionWithExercises } from "@/lib/types";
import { deleteOfflineDb, transact } from "./db";
import {
  complete,
  DEVICE_A,
  DEVICE_B,
  serverWorkout,
  SESSION_ID,
  setId,
  statuses,
  USER_A,
  USER_B,
} from "./fixtures";
import type { OfflineWorkoutSnapshot, OutboxEntry, SyncMetadata } from "./models";
import {
  acknowledge,
  adoptServer,
  beginAttempt,
  block,
  dropReplacedWorkouts,
  enqueue,
  exportLocalWorkout,
  FAILING_AFTER,
  findStoredActiveWorkout,
  isFailing,
  ANY_ACCOUNT,
  listUnsyncedWorkouts,
  readLocalWorkout,
  recordServerFailure,
  resolveWithServer,
} from "./store";

const read = () => readLocalWorkout(SESSION_ID, USER_A);
const change = (...args: Parameters<typeof complete>) =>
  enqueue(SESSION_ID, DEVICE_A, complete(...args));
const stale = {
  kind: "stale",
  code: "STALE_CONTROLLER",
  message: "The Controlling device changed",
} as const;
const refuseHead = async () => block((await beginAttempt(SESSION_ID, USER_A))!, stale);
const afterTakeover = (change: Partial<SessionWithExercises> = {}) =>
  serverWorkout({
    revision: 9,
    controllerEpoch: 2,
    controllerDeviceId: DEVICE_B,
    ...change,
  });
const readArchive = () =>
  transact(["recovery"], (tx) => tx.objectStore("recovery").get(SESSION_ID));

beforeEach(async () => {
  await deleteOfflineDb();
});

describe("adopting a server copy", () => {
  it("stores it, and replaces it with a newer one", async () => {
    await adoptServer(serverWorkout());
    await adoptServer(afterTakeover());
    expect((await read()).snapshot).toMatchObject({
      revision: 9,
      controllerEpoch: 2,
      controllerDeviceId: DEVICE_B,
    });
  });

  it("ignores one older than what is stored", async () => {
    await adoptServer(afterTakeover());
    await adoptServer(serverWorkout());
    expect((await read()).snapshot?.revision).toBe(9);
  });

  it("never overwrites queued work", async () => {
    await adoptServer(serverWorkout());
    await change(1);
    await adoptServer(afterTakeover());
    const { snapshot, queue } = await read();
    expect(queue).toHaveLength(1);
    expect(statuses(snapshot!.data)[0]).toBe("Completed");
  });
});

describe("queueing a change", () => {
  it("chains parallel changes without losing one", async () => {
    await adoptServer(serverWorkout());
    await Promise.all([change(1), change(2)]);
    const { snapshot, queue } = await read();
    expect(queue.map(({ sequence }) => sequence)).toEqual([0, 1]);
    expect(queue.map(({ envelope }) => envelope.expectedRevision)).toEqual([3, 4]);
    expect(statuses(snapshot!.data)).toEqual(["Completed", "Completed", "Pending"]);
  });

  it("saves nothing when the change is not allowed", async () => {
    await expect(change(1)).rejects.toThrow("not loaded");
    await adoptServer(serverWorkout());
    const before = await read();

    await expect(enqueue(SESSION_ID, DEVICE_B, complete(1))).rejects.toThrow(
      "Another device"
    );
    await expect(
      enqueue(SESSION_ID, DEVICE_A, { type: "Undo", sessionSetId: setId(1) })
    ).rejects.toThrow("completed set");
    expect(await read()).toEqual(before);
  });

  it("gives every refusal its code", async () => {
    await expect(change(1)).rejects.toMatchObject({ code: "NOT_LOADED" });
    await adoptServer(serverWorkout());
    await expect(enqueue(SESSION_ID, DEVICE_B, complete(1))).rejects.toMatchObject({
      code: "NOT_CONTROLLING",
    });
    await change(1);
    await refuseHead();
    await expect(change(2)).rejects.toMatchObject({ code: "BLOCKED" });
  });

  it("refuses when nobody controls the workout", async () => {
    await adoptServer(serverWorkout({ controllerDeviceId: null }));
    await expect(change(1)).rejects.toThrow("Another device");
  });

  it("refuses after the workout ended here, and while blocked", async () => {
    await adoptServer(serverWorkout());
    await enqueue(SESSION_ID, DEVICE_A, { type: "End" });
    await expect(change(1)).rejects.toThrow("Ended");
    await refuseHead();
    await expect(change(1)).rejects.toThrow("read-only");
  });
});

describe("acknowledging a command", () => {
  it("keeps the changes queued after it", async () => {
    await adoptServer(serverWorkout());
    await change(1);
    const first = (await beginAttempt(SESSION_ID, USER_A))!;
    await change(2);
    await acknowledge(first, 4);

    const { snapshot, queue } = await read();
    expect(snapshot?.revision).toBe(4);
    expect(statuses(snapshot!.data)).toEqual(["Completed", "Completed", "Pending"]);
    expect(queue.map(({ envelope }) => envelope.expectedRevision)).toEqual([4]);
  });

  it("does nothing once another tab settled it", async () => {
    await adoptServer(serverWorkout());
    await change(1);
    const first = (await beginAttempt(SESSION_ID, USER_A))!;
    await acknowledge(first, 4);
    await change(2);
    await acknowledge(first, 4);
    await block(first, stale);
    await recordServerFailure(first);

    const local = await read();
    expect(local.queue).toHaveLength(1);
    expect(local.queue[0].serverFailures).toBeUndefined();
    expect(local.block).toBeNull();
  });
});

describe("a refused command", () => {
  it("stops sending and keeps everything", async () => {
    await adoptServer(serverWorkout());
    await change(1);
    await change(2);
    await refuseHead();

    const { block: blocked, queue } = await read();
    expect(blocked).toEqual(stale);
    expect(queue).toHaveLength(2);
    await expect(beginAttempt(SESSION_ID, USER_A)).resolves.toBeNull();
  });

  it("archives the local copy before using the server's", async () => {
    await adoptServer(serverWorkout());
    await change(1);
    await refuseHead();
    await resolveWithServer(SESSION_ID, afterTakeover());

    expect(await read()).toMatchObject({
      queue: [],
      block: null,
      snapshot: { revision: 9, controllerEpoch: 2 },
      archived: true,
    });
    const archive = await readArchive();
    expect(archive?.outbox).toHaveLength(1);
    expect(archive?.exportText).toContain("SaveSet");
  });

  it("keeps the first archive when the workout conflicts again", async () => {
    await adoptServer(serverWorkout());
    await change(1, 11);
    await refuseHead();
    await resolveWithServer(
      SESSION_ID,
      serverWorkout({ revision: 9, controllerEpoch: 3 })
    );
    await change(1, 12);
    await refuseHead();
    await resolveWithServer(SESSION_ID, afterTakeover({ revision: 12 }));

    const archive = await readArchive();
    expect(archive?.later).toHaveLength(1);
    expect(archive?.exportText).toContain('"actualReps":11');
    expect(archive?.exportText).toContain('"actualReps":12');
    // Only the archived copies: the live one holds nothing unsynced.
    const exported = await exportLocalWorkout(SESSION_ID);
    expect(exported).toContain('"actualReps":11');
    expect(exported.match(/Workout recovery archive/g)).toHaveLength(2);
  });

  it("archives and forgets a workout the server no longer has", async () => {
    await adoptServer(serverWorkout());
    await change(1);
    await refuseHead();
    await resolveWithServer(SESSION_ID, null);
    expect(await read()).toEqual({
      snapshot: null,
      queue: [],
      block: null,
      archived: true,
    });
    expect((await readArchive())?.outbox).toHaveLength(1);
    expect((await readLocalWorkout(SESSION_ID, USER_B)).archived).toBe(false);
  });

  it("is not given up when nothing is wrong", async () => {
    await adoptServer(serverWorkout());
    await change(1);
    await resolveWithServer(SESSION_ID, afterTakeover());
    expect((await read()).queue).toHaveLength(1);
    expect(await readArchive()).toBeUndefined();
  });

  it("exports without changing anything", async () => {
    await adoptServer(serverWorkout());
    await change(1);
    await refuseHead();
    const before = await read();
    expect(await exportLocalWorkout(SESSION_ID)).toContain("Queued actions: 1");
    expect(await read()).toEqual(before);
    expect(await readArchive()).toBeUndefined();
  });
});

describe("two accounts in one browser", () => {
  it("hides and keeps the other account's work", async () => {
    await adoptServer(serverWorkout());
    await change(1);
    expect(await listUnsyncedWorkouts(USER_B)).toEqual([]);
    expect(await readLocalWorkout(SESSION_ID, USER_B)).toMatchObject({
      snapshot: null,
      queue: [],
    });
    await expect(beginAttempt(SESSION_ID, USER_B)).resolves.toBeNull();
    expect((await read()).queue).toHaveLength(1);
  });

  it("shows nothing when no account is known", async () => {
    await adoptServer(serverWorkout());
    await change(1);
    expect((await readLocalWorkout(SESSION_ID, null)).snapshot).toBeNull();
    expect(await listUnsyncedWorkouts(null)).toEqual([]);
    expect(await listUnsyncedWorkouts(ANY_ACCOUNT)).toHaveLength(1);
  });
});

it("ignores a leftover refusal of another command", async () => {
  await adoptServer(serverWorkout());
  await transact(["syncMetadata"], (tx) =>
    tx.objectStore("syncMetadata").put({
      sessionId: SESSION_ID,
      state: "sync-conflicted",
      lastAcknowledgedRevision: 3,
      operationId: "8f75a333-d22e-41f0-afb5-00f2069cbe24",
      updatedAt: 1,
    })
  );
  await change(1);
  expect((await read()).block).toBeNull();
});

it("offers to give up after the server failed many times", async () => {
  await adoptServer(serverWorkout());
  await change(1);
  for (let i = 0; i < FAILING_AFTER; i += 1) {
    expect(isFailing(await read())).toBe(false);
    await recordServerFailure((await beginAttempt(SESSION_ID, USER_A))!);
  }
  expect(isFailing(await read())).toBe(true);
  await change(2);
  await resolveWithServer(SESSION_ID, afterTakeover());
  expect((await readArchive())?.outbox).toHaveLength(2);
});

it("lists workouts with unsynced changes", async () => {
  await adoptServer(serverWorkout());
  expect(await listUnsyncedWorkouts(USER_A)).toEqual([]);
  await change(1);
  expect(await listUnsyncedWorkouts(USER_A)).toEqual([
    { sessionId: SESSION_ID, name: "Push" },
  ]);
});

describe("records written by older versions", () => {
  const write = (records: {
    snapshot?: Partial<OfflineWorkoutSnapshot>;
    queued?: boolean;
    metadata?: Partial<SyncMetadata>;
  }) =>
    transact(["snapshots", "outbox", "syncMetadata"], async (tx) => {
      const data = serverWorkout();
      await tx.objectStore("snapshots").put({
        sessionId: SESSION_ID,
        revision: 3,
        controllerEpoch: 1,
        controllerDeviceId: DEVICE_A,
        status: "Active",
        data,
        updatedAt: 1,
        ...records.snapshot,
      });
      if (records.queued) {
        await tx.objectStore("outbox").put({
          operationId: "8f75a333-d22e-41f0-afb5-00f2069cbe24",
          sessionId: SESSION_ID,
          controllerEpoch: 1,
          controllerDeviceId: DEVICE_A,
          // Old versions did not chain this copy.
          expectedRevision: 3,
          envelope: {
            operationId: "8f75a333-d22e-41f0-afb5-00f2069cbe24",
            sessionId: SESSION_ID,
            deviceId: DEVICE_A,
            controllerEpoch: 1,
            expectedRevision: 5,
            command: complete(1),
          },
          sequence: 2,
          createdAt: 1,
          attempts: 1,
        } satisfies OutboxEntry);
      }
      if (records.metadata) {
        await tx.objectStore("syncMetadata").put({
          sessionId: SESSION_ID,
          state: "online",
          lastAcknowledgedRevision: 3,
          updatedAt: 1,
          ...records.metadata,
        });
      }
    });

  it.each(["syncing", "sync-pending", "online", "offline"] as const)(
    "ignores a stored %s state",
    async (state) => {
      await write({
        queued: true,
        metadata: { state, errorCode: "NETWORK_ERROR" },
      });
      expect((await read()).block).toBeNull();
      await expect(beginAttempt(SESSION_ID, USER_A)).resolves.not.toBeNull();
    }
  );

  it("continues an old queue", async () => {
    await write({ queued: true });
    await change(2);
    const { queue } = await read();
    expect(queue.map(({ sequence }) => sequence)).toEqual([2, 3]);
    expect(queue[1].envelope.expectedRevision).toBe(6);
  });

  it.each([
    { metadata: { state: "sync-conflicted", errorCode: "STALE_REVISION" } },
    { snapshot: { status: "Sync-conflicted" } },
  ] as const)("stays blocked with a queue: %o", async (records) => {
    await write({ queued: true, ...records });
    expect((await read()).block).toMatchObject({
      kind: "stale",
      code: "STALE_REVISION",
    });
  });

  it("is not blocked without a queue, and the leftover is cleared", async () => {
    await write({
      snapshot: { status: "Sync-conflicted" },
      metadata: { state: "sync-conflicted", errorCode: "STALE_REVISION" },
    });
    expect((await read()).block).toBeNull();
    await adoptServer(serverWorkout());
    await change(1);
    expect((await read()).block).toBeNull();
  });

  it("accepts changes after a pending wrapper status", async () => {
    await write({ snapshot: { status: "Sync-pending" } });
    await change(1);
    expect((await read()).snapshot?.status).toBe("Active");
  });
});

describe("the stored Active workout", () => {
  const OTHER = "9d5a3a55-6a53-4b1d-9d77-5d9f3b8a1c11";
  const find = (userId: string | null = USER_A) =>
    findStoredActiveWorkout(userId, DEVICE_A);
  const newer = serverWorkout({
    id: OTHER,
    templateName: "Pull",
    startTime: "2026-12-22T11:00:00.000Z" as never,
  });

  it("is this account's newest one that this device controls", async () => {
    await adoptServer(serverWorkout());
    expect(await find()).toEqual({ sessionId: SESSION_ID, name: "Push" });
    expect(await find(USER_B)).toBeNull();
    expect(await find(null)).toBeNull();
    await adoptServer(newer);
    expect((await find())?.name).toBe("Pull");
    await adoptServer({ ...newer, revision: 4, controllerDeviceId: DEVICE_B });
    expect((await find())?.name).toBe("Push");
    await adoptServer(serverWorkout({ revision: 4, status: "Partial" }));
    expect(await find()).toBeNull();
  });

  it("goes once the server names another one", async () => {
    await adoptServer(serverWorkout());
    await adoptServer(newer);
    await dropReplacedWorkouts(USER_A, OTHER, Date.now() + 1);
    expect((await read()).snapshot).toBeNull();
    expect((await find())?.name).toBe("Pull");
    await dropReplacedWorkouts(USER_A, null, Date.now() + 1);
    expect(await find()).toBeNull();
  });

  it("stays for queued work, another account or an older answer", async () => {
    await adoptServer(serverWorkout());
    await dropReplacedWorkouts(USER_A, null, Date.now() - 1_000);
    await dropReplacedWorkouts(USER_B, null, Date.now() + 1);
    expect((await read()).snapshot).not.toBeNull();
    await change(1);
    await dropReplacedWorkouts(USER_A, OTHER, Date.now() + 1_000);
    expect((await read()).queue).toHaveLength(1);
  });
});

it("says that a workout has no name, and leaves the words to the screen", async () => {
  await adoptServer(serverWorkout({ templateName: null }));
  await change(1);
  const unnamed = { sessionId: SESSION_ID, name: null };
  expect(await listUnsyncedWorkouts(USER_A)).toEqual([unnamed]);
  expect(await findStoredActiveWorkout(USER_A, DEVICE_A)).toEqual(unnamed);
});

it("drops the English name that older versions stored, at the next server read", async () => {
  await adoptServer(serverWorkout({ templateName: "Workout" }));
  await adoptServer(serverWorkout({ templateName: null }));
  expect((await read()).snapshot?.data.templateName).toBeNull();
});
