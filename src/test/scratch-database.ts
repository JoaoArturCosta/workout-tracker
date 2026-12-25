import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client, Pool } from "pg";

import * as schema from "@/lib/db/schema";
import { assertTestDatabaseUrl } from "./db";

/** An empty database on the test server, so that a test can give it any history. */
export function scratchDatabase(name: string) {
  const onServer = async (...statements: string[]) => {
    assertTestDatabaseUrl();
    const client = new Client({ connectionString: process.env.TEST_DATABASE_URL });
    await client.connect();
    try {
      for (const statement of statements) await client.query(statement);
    } finally {
      await client.end();
    }
  };
  const drop = `drop database if exists ${name} with (force)`;
  return {
    /** Makes it again if it is there, and answers its address. */
    create: async () => {
      await onServer(drop, `create database ${name}`);
      const address = new URL(process.env.TEST_DATABASE_URL!);
      address.pathname = name;
      return address.href;
    },
    drop: () => onServer(drop),
    onServer,
  };
}

/**
 * A database of its own with every migration, for a test that reads all rows of all
 * tables: in the shared one, the other files write at the same time.
 */
export async function ownDatabase(name: string) {
  const scratch = scratchDatabase(name);
  const pool = new Pool({ connectionString: await scratch.create(), max: 40 });
  const db = drizzle(pool, { schema });
  await migrate(db, { migrationsFolder: "drizzle" });
  return {
    db,
    pool,
    remove: async () => {
      await pool.end();
      // Without force: `end` answers before Postgres has closed every connection, and to
      // cut one then is an error that no test catches. A plain drop waits for them.
      await scratch.onServer(`drop database ${name}`);
    },
  };
}
