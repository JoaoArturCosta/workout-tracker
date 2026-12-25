import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import journal from "../../drizzle/meta/_journal.json";
import { scratchDatabase } from "./scratch-database";

// drizzle-kit writes these files, and two of its statements in 0009 were changed by
// hand. The other tests run on a database that is there already, so they would not
// notice that a file generated again has lost them.
const FOLDER = "drizzle";
const scratch = scratchDatabase(`migrations_${process.pid}`);

describe.skipIf(!process.env.TEST_DATABASE_URL)("the migration files", () => {
  let address: string;
  const connect = async () => {
    const client = new Client({ connectionString: address });
    await client.connect();
    return client;
  };
  const apply = async (migrationsFolder = FOLDER) => {
    const client = await connect();
    await migrate(drizzle(client), { migrationsFolder }).finally(() => client.end());
  };

  beforeEach(async () => {
    // Supabase provides these two roles, and 0005 names them.
    for (const role of ["anon", "authenticated"]) {
      await scratch.onServer(
        `do $$ begin create role ${role}; exception when duplicate_object or unique_violation then null; end $$`
      );
    }
    address = await scratch.create();
  });
  afterEach(() => scratch.drop());

  it("build the database from nothing, in the order of the journal", async () => {
    await apply();
    const client = await connect();
    const { rows } = await client
      .query("select count(*)::int as applied from drizzle.__drizzle_migrations")
      .finally(() => client.end());
    expect(rows).toEqual([{ applied: journal.entries.length }]);
  });

  it("the one for Coached templates gives up when a workout holds a table", async () => {
    const tag = "0009_coached_templates";
    const before = mkdtempSync(path.join(tmpdir(), "migrations-"));
    cpSync(FOLDER, before, { recursive: true });
    const entries = journal.entries.slice(0, journal.entries.findIndex((one) => one.tag === tag));
    expect(entries).toHaveLength(9);
    writeFileSync(path.join(before, "meta/_journal.json"), JSON.stringify({ ...journal, entries }));
    await apply(before).finally(() => rmSync(before, { recursive: true }));

    const workout = await connect();
    try {
      await workout.query("begin");
      await workout.query("lock table session_exercises in row exclusive mode");
      await expect(apply()).rejects.toMatchObject({ cause: { code: "55P03" } });
    } finally {
      await workout.end();
    }
    await apply();
  }, 15_000);
});
