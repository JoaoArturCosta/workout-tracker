import { afterAll, describe, expect, it, vi } from "vitest";

import { createTestDatabase } from "@/test/db";

vi.mock("@/env.mjs", () => ({
  env: { DATABASE_URL: process.env.TEST_DATABASE_URL },
}));

describe.skipIf(!process.env.TEST_DATABASE_URL)("the shared pool", () => {
  let end = async () => {};
  afterAll(() => end());

  it("survives losing a connection nobody is using", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { db } = await import("./index");
    const other = createTestDatabase().pool;
    end = async () => {
      log.mockRestore();
      await Promise.all([db.$client.end(), other.end()]);
    };
    const { rows } = await db.$client.query("select pg_backend_pid() as pid");
    await other.query("select pg_terminate_backend($1)", [rows[0].pid]);

    // Without a listener this is an uncaught exception, which ends the server.
    await expect
      .poll(() => log.mock.calls)
      .toEqual([["Idle database connection lost", { code: "57P01" }]]);
    expect((await db.$client.query("select 1 as one")).rows).toEqual([{ one: 1 }]);
  });
});
