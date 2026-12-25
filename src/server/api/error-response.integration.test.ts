import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import type { Database } from "@/lib/db";
import { appRouter } from "@/server/api/root";
import { logServerError } from "@/server/api/log-error";
import { createTestDatabase } from "@/test/db";
import { createTestContext } from "@/test/server-context";

// No row in `users`, so saving anything for this account breaks a foreign key.
const userId = "80000000-0000-4000-8000-000000000001";
const weight = 87.65;
const today = new Date().toISOString().slice(0, 10);

describe.skipIf(!process.env.TEST_DATABASE_URL)("an unexpected database error", () => {
  let db: Database;
  let pool: ReturnType<typeof createTestDatabase>["pool"];

  beforeAll(() => {
    ({ db, pool } = createTestDatabase());
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(() => pool.end());

  it("reaches the browser and the log without SQL values", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    // Through the HTTP handler: a direct caller skips the error formatter.
    const response = await fetchRequestHandler({
      endpoint: "/api/trpc",
      router: appRouter,
      req: new Request("http://localhost/api/trpc/checkin.saveDay", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ date: today, values: { weightKg: weight } }),
      }),
      createContext: () => createTestContext({ db, userId }),
      onError: logServerError,
    });

    expect(response.status).toBe(500);
    const body = await response.text();
    expect(JSON.parse(body).error).toEqual({
      message: "Something went wrong. Please try again.",
      code: -32603,
      data: {
        code: "INTERNAL_SERVER_ERROR",
        httpStatus: 500,
        path: "checkin.saveDay",
        zodError: null,
        domainErrorCode: null,
      },
    });
    for (const secret of ["Failed query", "params", String(weight), userId]) {
      expect(body).not.toContain(secret);
    }

    expect(log).toHaveBeenCalledTimes(1);
    const logged = log.mock.calls[0];
    expect(logged[1]).toEqual({
      path: "checkin.saveDay",
      name: "error",
      sqlState: "23503",
      constraint: expect.stringContaining("daily_checkins"),
      query: expect.stringContaining('insert into "daily_checkins"'),
    });
    // Everything console.error would print, also from nested errors.
    const { inspect } = await import("node:util");
    const text = logged.map((part) => inspect(part, { depth: 10 })).join(" ");
    for (const value of [String(weight), userId, "params", "is not present"]) {
      expect(text).not.toContain(value);
    }
  });
});
