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

// Without a listener, losing an idle connection ends the server process. The
// pool has already dropped that connection, and the next query opens another.
pool.on("error", (error: Error & { code?: string }) => {
  console.error("Idle database connection lost", { code: error.code ?? null });
});

// Create the Drizzle database instance
export const db = drizzle(pool, { schema });

// Export types for convenience
export type Database = typeof db;
export * from "./schema";
