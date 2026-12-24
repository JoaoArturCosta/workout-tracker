import { inspect } from "node:util";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";

import type { Database } from "@/lib/db";
import { pushSubscriptions, users } from "@/lib/db/schema";
import { acceptWorkerAck } from "@/server/alerts/ack-service";
import { logServerError } from "@/server/api/log-error";
import { createTestDatabase } from "@/test/db";
import { removeUsers } from "@/test/remove-users";
import { createTestContext } from "@/test/server-context";
import { deviceRouter } from "./device";

const { sendNotification } = vi.hoisted(() => ({ sendNotification: vi.fn() }));
// Only the push provider is replaced; the rest runs as in production.
vi.mock("web-push", () => ({ default: { sendNotification } }));
vi.mock("@/env.mjs", () => ({
  env: {
    DATABASE_URL: process.env.TEST_DATABASE_URL,
    QSTASH_TOKEN: "test",
    QSTASH_CURRENT_SIGNING_KEY: "test",
    QSTASH_NEXT_SIGNING_KEY: "test",
    NEXT_PUBLIC_VAPID_PUBLIC_KEY: "test",
    VAPID_PRIVATE_KEY: "test",
    VAPID_SUBJECT: "mailto:test@example.test",
    APP_URL: "https://workouts.test",
  },
}));

const userId = "70000000-0000-4000-8000-000000000001";
const deviceId = "70000000-0000-4000-8000-000000000002";

describe.skipIf(!process.env.TEST_DATABASE_URL)("alert setup", () => {
  let db: Database;
  let pool: ReturnType<typeof createTestDatabase>["pool"];

  beforeAll(() => {
    ({ db, pool } = createTestDatabase());
  });
  const clean = () => removeUsers(db, [userId]);
  beforeEach(async () => {
    vi.clearAllMocks();
    await clean();
    await db.insert(users).values({ id: userId, email: "alert-setup@example.test" });
  });
  afterAll(async () => {
    await clean();
    await pool.end();
  });

  const device = () => deviceRouter.createCaller(createTestContext({ db, userId }));
  const subscribeOnly = (caller = device()) =>
    caller.replacePushSubscription({
      deviceId,
      endpoint: "https://web.push.apple.com/alert-setup-test",
      p256dh: "p".repeat(32),
      auth: "a".repeat(16),
      installed: true,
      workerVersion: "test-worker",
    });
  const subscribe = async () => {
    await device().register({ deviceId });
    return subscribeOnly();
  };

  it("is ready once the device has shown the test alert", async () => {
    sendNotification.mockResolvedValue({ statusCode: 201 });
    const { subscriptionId } = await subscribe();
    const { attemptId, status } = await device().startReadinessTest({ deviceId, subscriptionId });
    expect(status).toBe("Pending");
    expect(await device().readinessTestStatus({ attemptId })).toEqual({ status: "Pending" });

    const payload = JSON.parse(sendNotification.mock.calls[0][1]);
    expect(payload).toMatchObject({ kind: "readiness-test", alertId: attemptId });
    const shown = await acceptWorkerAck(db, {
      alertId: payload.alertId,
      attemptNonce: payload.attemptNonce,
      event: "ShowResolved",
      occurredAt: new Date().toISOString(),
    });
    expect(shown).toBe(true);
    expect(await device().readinessTestStatus({ attemptId })).toEqual({ status: "Passed" });
    expect(await device().pushStatus({ deviceId })).toMatchObject({ backgroundAlertReady: true });
  });

  it("says so when the push provider refuses the test alert", async () => {
    sendNotification.mockRejectedValue(Object.assign(new Error("no"), { statusCode: 403 }));
    const { subscriptionId } = await subscribe();
    const test = await device().startReadinessTest({ deviceId, subscriptionId });
    expect(test.status).toBe("Failed");
    expect(await device().pushStatus({ deviceId })).toMatchObject({ backgroundAlertReady: false });
  });

  it("asks to wait after three test alerts in a minute", async () => {
    sendNotification.mockResolvedValue({ statusCode: 201 });
    const { subscriptionId } = await subscribe();
    const start = () => device().startReadinessTest({ deviceId, subscriptionId });
    for (let test = 0; test < 3; test++) await start();
    await expect(start()).rejects.toMatchObject({
      code: "TOO_MANY_REQUESTS",
      message: "Too many readiness tests. Wait one minute.",
    });
  });

  it("says so when the subscription is revoked while the test starts", async () => {
    const { subscriptionId } = await subscribe();
    // Hold the start between its first look at the subscription and its second.
    const gate = await pool.connect();
    try {
      await gate.query("begin");
      await gate.query("lock table readiness_attempts in access exclusive mode");
      const { rows } = await gate.query("select pg_backend_pid() as pid");
      const refused = expect(
        device().startReadinessTest({ deviceId, subscriptionId })
      ).rejects.toMatchObject({
        code: "PRECONDITION_FAILED",
        message: "Active push subscription not found",
      });
      await expect
        .poll(
          async () => {
            // By its query: other test files may wait for the same table.
            const waiting = await pool.query(
              `select 1 from pg_stat_activity where $1 = any(pg_blocking_pids(pid))
               and query like 'select count(*) from "readiness_attempts"%'`,
              [rows[0].pid]
            );
            return waiting.rowCount;
          },
          { timeout: 5_000, interval: 20 }
        )
        .toBe(1);
      await db
        .update(pushSubscriptions)
        .set({ revokedAt: new Date() })
        .where(eq(pushSubscriptions.id, subscriptionId));
      await gate.query("rollback");
      await refused;
      expect(sendNotification).not.toHaveBeenCalled();
    } finally {
      // Closing the connection also ends the transaction after a failure.
      gate.release(true);
    }
  }, 10_000);

  it("keeps the reason of a failed setup for the log", async () => {
    const closed = createTestDatabase();
    await closed.pool.end();
    const caller = deviceRouter.createCaller(createTestContext({ db: closed.db, userId }));
    const error = await subscribeOnly(caller).then(
      () => expect.fail("expected a failure"),
      (reason) => reason
    );
    expect(error).toMatchObject({ code: "INTERNAL_SERVER_ERROR" });

    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    logServerError({ path: "device.replacePushSubscription", error });
    const logged = inspect(log.mock.calls, { depth: 10 });
    log.mockRestore();
    expect(logged).toContain("Cannot use a pool after calling end on the pool");
  });
});
