import type { PoolConfig } from "pg";

import { createTestDatabase } from "@/test/db";
import { makeAppRuntime } from "./runtime";

/** A runtime over TEST_DATABASE_URL. End its pool after the tests. */
export function createTestRuntime(options?: PoolConfig) {
  const { db, pool } = createTestDatabase({
    // A test that uses up the pool fails instead of hanging.
    connectionTimeoutMillis: 2_000,
    ...options,
  });
  return { runtime: makeAppRuntime(db), db, pool };
}
