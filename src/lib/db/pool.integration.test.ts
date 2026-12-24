import { sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createTestDatabase } from "@/test/db";
import type { Database } from "./index";

vi.mock("@/env.mjs", () => ({
  env: { DATABASE_URL: process.env.TEST_DATABASE_URL },
}));

// Without a listener each loss is an uncaught exception, which ends the server.
describe.skipIf(!process.env.TEST_DATABASE_URL)("the shared pool", () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  let db: Database;
  let other: ReturnType<typeof createTestDatabase>["pool"];

  beforeEach(async () => {
    log.mockClear();
    ({ db } = await import("./index"));
    other ??= createTestDatabase().pool;
  });
  afterAll(async () => {
    log.mockRestore();
    await Promise.all([db?.$client.end(), other?.end()]);
  });

  const backendPid = async (on: Pick<Database, "execute">) => {
    const { rows } = await on.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
    return rows[0].pid;
  };
  /** End the connection and wait until the pool's client has heard of it. */
  const kill = async (pid: number) => {
    await other.query("select pg_terminate_backend($1)", [pid]);
    await expect.poll(() => log.mock.calls[0], { timeout: 5_000 }).toEqual([
      "Database connection lost",
      { code: "57P01", message: "terminating connection due to administrator command" },
    ]);
  };
  const works = async () => (await db.$client.query("select 1 as one")).rows;

  it("survives losing a connection nobody is using", async () => {
    await kill(await backendPid(db));
    expect(await works()).toEqual([{ one: 1 }]);
  }, 10_000);

  it("survives losing a connection between two statements of a transaction", async () => {
    const lost = db.transaction(async (tx) => {
      await kill(await backendPid(tx));
      await tx.execute(sql`select 1`);
    });
    await expect(lost).rejects.toThrow();
    expect(await works()).toEqual([{ one: 1 }]);
  }, 10_000);
});
