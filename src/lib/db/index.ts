import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { env } from "@/env.mjs";
import * as schema from "./schema";

// Create a connection pool
const pool = new Pool({
  connectionString: env.DATABASE_URL,
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 2000,
});

// Without a listener, losing a connection ends the server process. The pool
// itself listens only while a client is idle, not during a transaction.
pool.on("connect", (client) => {
  client.on("error", (error: Error & { code?: string }) => {
    // Reported while no query runs, so the message holds no values.
    console.error("Database connection lost", {
      code: error.code ?? null,
      message: error.message,
    });
  });
});
// The pool repeats the error of an idle client, which needs a listener too.
pool.on("error", () => {});

// Create the Drizzle database instance
export const db = drizzle(pool, { schema });

// Export types for convenience
export type Database = typeof db;
export * from "./schema";
