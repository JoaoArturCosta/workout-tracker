import { beforeEach, expect, it, vi } from "vitest";

import { deleteOfflineDb, getDeviceId, transact } from "./db";
import {
  complete,
  DEVICE_A,
  DEVICE_B,
  serverWorkout,
  SESSION_ID,
  USER_A,
  USER_B,
} from "./fixtures";
import {
  adoptServer,
  beginAttempt,
  block,
  enqueue,
  listUnsyncedWorkouts,
  removeWorkoutsOf,
  resolveWithServer,
} from "./store";
import { onOtherTabChange } from "./tabs";

const STORES = ["device", "snapshots", "outbox", "syncMetadata", "timers", "recovery"] as const;
const id = (n: number) => `11111111-0000-4000-8000-00000000000${n}`;

/** Everything stored on this device. */
const contents = () =>
  transact([...STORES], async (tx) =>
    Object.fromEntries(
      await Promise.all(
        STORES.map(async (store) => [store, await tx.objectStore(store).getAll()] as const)
      )
    )
  );

/** A synced workout, one with unsynced sets, and one with an archive and a new conflict. */
async function seed(userId: string, ids: string[]) {
  const [synced, unsynced, conflicted] = ids;
  for (const sessionId of ids) await adoptServer(serverWorkout({ id: sessionId, userId }));
  void synced;
  await enqueue(unsynced, DEVICE_A, complete(1));
  await enqueue(unsynced, DEVICE_A, complete(2));
  const refuse = async () => {
    await enqueue(conflicted, DEVICE_A, complete(1));
    const reason = { kind: "stale", code: "STALE_REVISION", message: "" } as const;
    await block((await beginAttempt(conflicted, userId))!, reason);
  };
  await refuse();
  await resolveWithServer(conflicted, serverWorkout({ id: conflicted, userId }));
  await refuse();
  await transact(["timers"], (tx) =>
    tx.objectStore("timers").put({ id: `timer-${synced}`, sessionId: synced })
  );
}

const ofA = [id(1), id(2), id(3)];
const ofB = [id(4), id(5), id(6)];

beforeEach(async () => {
  await deleteOfflineDb();
});

it("leaves the device exactly as if the person had never used it", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-24T10:00:00Z") });
  let operation = 0;
  const uuid = vi
    .spyOn(crypto, "randomUUID")
    .mockImplementation(() => `22222222-0000-4000-8000-${String(operation++).padStart(12, "0")}`);
  const deviceId = await getDeviceId();
  await seed(USER_B, ofB);
  const without = await contents();
  expect(without.outbox).toHaveLength(3);

  await seed(USER_A, ofA);
  expect(await contents()).not.toEqual(without);
  await removeWorkoutsOf(USER_A);

  expect(await contents()).toEqual(without);
  expect(await getDeviceId()).toBe(deviceId);
  expect(await listUnsyncedWorkouts(USER_B)).toHaveLength(2);
  uuid.mockRestore();
  vi.useRealTimers();
});

it("finds the owner in a queued change or an archive when the workout is gone", async () => {
  await seed(USER_A, ofA);
  await seed(USER_B, ofB);
  await transact(["snapshots"], (tx) => tx.objectStore("snapshots").clear());
  await removeWorkoutsOf(USER_A);
  const { outbox, recovery, syncMetadata } = await contents();
  const sessions = (rows: unknown[]) =>
    new Set(rows.map((row) => (row as { sessionId: string }).sessionId));
  expect(sessions(outbox)).toEqual(new Set([id(5), id(6)]));
  expect(sessions(recovery)).toEqual(new Set([id(6)]));
  expect(sessions(syncMetadata)).toEqual(new Set([id(6)]));
});

it("goes by the workout itself when what is stored beside it names someone else", async () => {
  const conflicted = id(3);
  await seed(USER_A, ofA);
  // The server gave this workout to Bea after the archive of Ana's changes was made.
  await transact(["snapshots", "outbox"], async (tx) => {
    const workout = serverWorkout({ id: conflicted, userId: USER_B });
    const store = tx.objectStore("snapshots");
    await store.put({ ...(await store.get(conflicted))!, data: workout });
    await tx.objectStore("outbox").clear();
  });
  const before = await contents();
  expect(before.recovery).toHaveLength(1);

  await removeWorkoutsOf(USER_A);
  const { snapshots, recovery } = await contents();
  expect(snapshots).toEqual([expect.objectContaining({ sessionId: conflicted })]);
  expect(recovery).toEqual(before.recovery);

  await removeWorkoutsOf(USER_B);
  const after = await contents();
  expect([...after.snapshots, ...after.recovery]).toEqual([]);
});

it("takes the changes of older versions, which name nobody, with their workout", async () => {
  await seed(USER_A, ofA);
  await transact(["outbox"], async (tx) => {
    const store = tx.objectStore("outbox");
    for (const entry of await store.getAll()) {
      await store.put({ ...entry, envelope: { ...entry.envelope, accountId: undefined } });
    }
  });
  await removeWorkoutsOf(USER_A);
  expect((await contents()).outbox).toEqual([]);
});

it("keeps a workout that says nowhere whose it is", async () => {
  await adoptServer(serverWorkout({ userId: undefined, controllerDeviceId: DEVICE_B }));
  await removeWorkoutsOf(USER_A);
  expect((await contents()).snapshots).toHaveLength(1);
});

it("tells the other tabs which workouts are gone", async () => {
  const tab = new BroadcastChannel("workout-tracker-offline");
  const heard: string[] = [];
  tab.onmessage = ({ data }) => void heard.push(data);
  await adoptServer(serverWorkout({ userId: USER_A }));
  await vi.waitFor(() => expect(heard).toHaveLength(1));
  heard.length = 0;
  await removeWorkoutsOf(USER_A);
  await vi.waitFor(() => expect(heard).toEqual([SESSION_ID]));
  tab.close();
  onOtherTabChange(() => {})();
});
