import { beforeEach, describe, expect, it, vi } from "vitest";

import type { CommandEnvelope } from "@/lib/workouts/contracts";
import { deleteOfflineDb } from "./db";
import {
  complete,
  DEVICE_A,
  serverWorkout,
  SESSION_ID,
  statuses,
  USER_A,
  USER_B,
} from "./fixtures";
import * as store from "./store";
import {
  classifyFailure,
  deriveSyncView,
  drainAll,
  drainOutbox,
  retryDelay,
} from "./sync";

/** The shape of an error from our own API. */
const apiError = (httpStatus: number, domainErrorCode?: string) =>
  Object.assign(new Error("Refused"), {
    data: { httpStatus, code: "X", domainErrorCode: domainErrorCode ?? null },
  });
/** The shape of a tRPC error for a gateway's HTML page. */
const gatewayError = (status: number) =>
  Object.assign(new Error("Unexpected token <"), {
    meta: { response: { status } },
  });

const change = (n: number) => store.enqueue(SESSION_ID, DEVICE_A, complete(n));
const read = () => store.readLocalWorkout(SESSION_ID, USER_A);
const accept = async (envelope: CommandEnvelope) => ({
  revision: envelope.expectedRevision + 1,
});

beforeEach(async () => {
  vi.restoreAllMocks();
  await deleteOfflineDb();
  await store.adoptServer(serverWorkout());
});

describe("drainOutbox", () => {
  it("sends each command once and in order, however often it is called", async () => {
    await change(1);
    await change(2);
    const send = vi.fn(accept);
    const drains = [1, 2, 3].map(() => drainOutbox(SESSION_ID, send, USER_A));
    await expect(Promise.all(drains)).resolves.toContainEqual({
      outcome: "settled",
      acknowledged: 2,
    });

    expect(send.mock.calls.map(([sent]) => sent.expectedRevision)).toEqual([3, 4]);
    expect(await read()).toMatchObject({ queue: [], snapshot: { revision: 5 } });
  });

  it("sends a change made while another is being sent", async () => {
    await change(1);
    const send = vi.fn(async (envelope: CommandEnvelope) => {
      if (send.mock.calls.length === 1) await change(2);
      return accept(envelope);
    });
    await drainOutbox(SESSION_ID, send, USER_A);

    const { queue, snapshot } = await read();
    expect(send).toHaveBeenCalledTimes(2);
    expect(queue).toEqual([]);
    expect(statuses(snapshot!.data)).toEqual(["Completed", "Completed", "Pending"]);
  });

  it("does not miss a change made just as the queue ran out", async () => {
    await change(1);
    const send = vi.fn(accept);
    const beginAttempt = store.beginAttempt;
    let joined: Promise<unknown> | undefined;
    vi.spyOn(store, "beginAttempt").mockImplementation(async (...args) => {
      const entry = await beginAttempt(...args);
      if (!entry && !joined) {
        await change(2);
        joined = drainOutbox(SESSION_ID, send, USER_A);
      }
      return entry;
    });
    await drainOutbox(SESSION_ID, send, USER_A);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it.each([
    [409, "STALE_REVISION", "stale"],
    [409, "STALE_CONTROLLER", "stale"],
    [400, "INVALID_TRANSITION", "rejected"],
    [404, "WORKOUT_NOT_FOUND", "rejected"],
  ])("stops for good at %i %s", async (status, code, kind) => {
    await change(1);
    await change(2);
    const send = vi.fn().mockRejectedValue(apiError(status, code));
    await drainOutbox(SESSION_ID, send, USER_A);
    await drainOutbox(SESSION_ID, send, USER_A);

    expect(send).toHaveBeenCalledOnce();
    const { block, queue } = await read();
    expect(block).toMatchObject({ kind, code });
    expect(queue).toHaveLength(2);
  });

  it.each([
    ["a lost connection", new TypeError("Failed to fetch"), undefined],
    ["a server error", apiError(500), 1],
    ["a gateway error", gatewayError(502), 1],
    ["a rate limit", apiError(429), undefined],
  ])("keeps the command after %s", async (_name, error, serverFailures) => {
    await change(1);
    const send = vi.fn().mockRejectedValueOnce(error).mockImplementation(accept);
    await expect(drainOutbox(SESSION_ID, send, USER_A)).resolves.toMatchObject({
      outcome: "retry",
    });
    const { block, queue } = await read();
    expect(block).toBeNull();
    expect(queue[0].serverFailures).toBe(serverFailures);

    await drainOutbox(SESSION_ID, send, USER_A);
    expect((await read()).queue).toEqual([]);
  });

  it("waits for a sign-in after a 401", async () => {
    await change(1);
    const send = vi.fn().mockRejectedValue(apiError(401));
    await expect(drainOutbox(SESSION_ID, send, USER_A)).resolves.toMatchObject({
      outcome: "signed-out",
    });
    expect((await read()).block).toBeNull();
  });

  const unowned = { ...serverWorkout(), userId: undefined as never };

  it.each([
    ["the server sees another account", apiError(401), serverWorkout(), USER_A],
    [
      "an unowned workout from an older version is not found",
      apiError(404, "WORKOUT_NOT_FOUND"),
      unowned,
      store.ANY_ACCOUNT,
    ],
  ])("waits for the owner when %s", async (_name, error, workout, userId) => {
    await store.adoptServer(workout);
    await change(1);
    // This tab still believes its own account is signed in.
    const send = vi.fn().mockRejectedValueOnce(error).mockImplementation(accept);
    await expect(drainOutbox(SESSION_ID, send, userId)).resolves.toMatchObject({
      outcome: "signed-out",
    });
    expect(send.mock.calls[0][0].accountId).toBe(workout.userId);
    expect(await store.readLocalWorkout(SESSION_ID, userId)).toMatchObject({ block: null, queue: [{}] });

    await drainOutbox(SESSION_ID, send, userId);
    expect((await store.readLocalWorkout(SESSION_ID, userId)).queue).toEqual([]);
  });

  it("sends an unowned workout only for the account that can read it", async () => {
    await store.adoptServer(unowned);
    await change(1);
    const send = vi.fn(accept);
    const notFound = vi.fn().mockRejectedValue(apiError(404, "NOT_FOUND"));

    await expect(drainAll(send, notFound, USER_B)).resolves.toBe(0);
    expect(send).not.toHaveBeenCalled();
    expect(await store.listUnsyncedWorkouts(USER_B)).toEqual([]);
    expect(await store.readLocalWorkout(SESSION_ID, USER_B)).toMatchObject({
      snapshot: null,
      queue: [],
    });

    const load = vi.fn().mockResolvedValue(serverWorkout());
    await expect(drainAll(send, load, USER_A)).resolves.toBe(1);
    expect(await read()).toMatchObject({ queue: [], block: null });
    expect((await read()).snapshot?.data.userId).toBe(USER_A);
  });

  it("tells the server how long ago the change was made", async () => {
    await store.enqueue(
      SESSION_ID,
      DEVICE_A,
      complete(1),
      new Date(Date.now() - 90_000)
    );
    const send = vi.fn(accept);
    await drainOutbox(SESSION_ID, send, USER_A);
    const { ageMs } = send.mock.calls[0][0];
    expect(ageMs).toBeGreaterThanOrEqual(90_000);
    expect(ageMs).toBeLessThan(95_000);
  });

  it("reports a storage failure as itself, not as a conflict", async () => {
    await change(1);
    vi.spyOn(store, "acknowledge").mockRejectedValueOnce(new Error("Disk full"));
    await expect(drainOutbox(SESSION_ID, vi.fn(accept), USER_A)).rejects.toThrow("Disk full");
    expect((await read()).block).toBeNull();

    // The next drain sends it again; the server answers from its receipt.
    await drainOutbox(SESSION_ID, vi.fn(accept), USER_A);
    expect((await read()).queue).toEqual([]);
  });

  it("gives up on a send that never answers", async () => {
    await change(1);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const send = vi.fn(
        (_envelope: CommandEnvelope, signal: AbortSignal) =>
          new Promise<never>((_resolve, reject) => {
            signal.addEventListener("abort", () => reject(signal.reason));
          })
      );
      const drain = drainOutbox(SESSION_ID, send, USER_A);
      await vi.waitFor(() => expect(send).toHaveBeenCalled());
      await vi.advanceTimersByTimeAsync(15_000);
      await expect(drain).resolves.toMatchObject({ outcome: "retry" });
    } finally {
      vi.useRealTimers();
    }
  });
});

it("treats an unknown failure as temporary", () => {
  expect(classifyFailure(undefined)).toEqual({ type: "retry", reason: "network" });
});

it("waits longer after each failure, up to a minute", () => {
  expect([1, 2, 5, 50].map(retryDelay)).toEqual([2_000, 5_000, 60_000, 60_000]);
});

describe("deriveSyncView", () => {
  const view = async (
    change: Partial<Parameters<typeof deriveSyncView>[0]> = {}
  ) =>
    deriveSyncView({
      local: await read(),
      storageError: null,
      online: true,
      lastOutcome: null,
      ...change,
    });

  it("names why changes are still here", async () => {
    expect(await view()).toEqual({ type: "idle" });
    await change(1);
    expect(await view()).toEqual({ type: "queued", count: 1, reason: "sending" });
    expect(await view({ online: false })).toMatchObject({ reason: "offline" });
    expect(await view({ lastOutcome: "retry" })).toMatchObject({ reason: "retrying" });
    expect(await view({ lastOutcome: "signed-out" })).toMatchObject({
      reason: "signed-out",
    });
    expect(await view({ storageError: "Disk full" })).toMatchObject({
      type: "storage-error",
    });
  });
});
