import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import journal from "../../drizzle/meta/_journal.json";
import { scratchDatabase } from "./scratch-database";

// drizzle-kit writes these files. Two of its statements in 0009 were changed by hand, and
// 0011 has a guard in front of its drop. The other tests run on a database that is there
// already, so they would not notice that a file generated again has lost them.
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
  /** Applies every migration that comes before this one. */
  const applyUntil = async (tag: string) => {
    const before = mkdtempSync(path.join(tmpdir(), "migrations-"));
    cpSync(FOLDER, before, { recursive: true });
    const index = journal.entries.findIndex((one) => one.tag === tag);
    expect(index).toBe(Number(tag.slice(0, 4)));
    const entries = journal.entries.slice(0, index);
    writeFileSync(path.join(before, "meta/_journal.json"), JSON.stringify({ ...journal, entries }));
    await apply(before).finally(() => rmSync(before, { recursive: true }));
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
    await applyUntil("0009_coached_templates");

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

  describe("the one that drops the old weights", () => {
    const TAG = "0011_drop_body_weight_logs";
    const vera = "80000000-0000-4000-8000-000000000011";
    const rui = "80000000-0000-4000-8000-000000000012";
    const HOLDS_ROWS = { cause: { message: expect.stringContaining("body_weight_logs holds rows") } };
    let client: Client;

    beforeEach(async () => {
      await applyUntil(TAG);
      client = await connect();
      await client.query("insert into users (id, email, time_zone) values ($1, $2, null), ($3, $4, $5)", [
        vera,
        "vera@example.test",
        rui,
        "rui@example.test",
        "America/New_York",
      ]);
    });
    afterEach(() => client.end());

    const log = (on: Client, userId: string, weight: number, at: string, unit = "kg") =>
      on.query(
        "insert into body_weight_logs (user_id, weight, unit, logged_at) values ($1, $2, $3, $4)",
        [userId, weight, unit, at]
      );
    const left = async () => {
      const { rows } = await client.query(
        `select to_regclass('body_weight_logs') is not null as "table",
                to_regtype('weight_unit') is not null as "unit",
                (select count(*)::int from drizzle.__drizzle_migrations) as applied`
      );
      return rows[0];
    };
    const before = { table: true, unit: true, applied: 11 };
    const logs = async () => (await client.query("select weight from body_weight_logs")).rows;

    it("drops the table and its unit when nothing is in it", async () => {
      expect(await left()).toEqual(before);
      await apply();
      expect(await left()).toEqual({ table: false, unit: false, applied: journal.entries.length });
    });

    it("fails and drops nothing when one weight is in it", async () => {
      await log(client, vera, 80.5, "2026-07-01 10:00");
      await expect(apply()).rejects.toMatchObject(HOLDS_ROWS);
      expect(await left()).toEqual(before);
      expect(await logs()).toEqual([{ weight: "80.50" }]);
    });

    it("sees a weight that is being saved while it starts", async () => {
      const save = await connect();
      try {
        await save.query("begin");
        await log(save, vera, 80.5, "2026-07-01 10:00");
        const refused = expect(apply()).rejects.toMatchObject(HOLDS_ROWS);
        await vi.waitFor(async () => {
          const { rows } = await client.query(
            "select 1 from pg_locks where not granted and relation = 'body_weight_logs'::regclass"
          );
          expect(rows).toHaveLength(1);
        });
        await save.query("commit");
        await refused;
      } finally {
        await save.end();
      }
      expect(await left()).toEqual(before);
      expect(await logs()).toEqual([{ weight: "80.50" }]);
    });

    it("gives up when something holds the table", async () => {
      const save = await connect();
      try {
        await save.query("begin");
        await save.query("lock table body_weight_logs in row exclusive mode");
        await expect(apply()).rejects.toMatchObject({ cause: { code: "55P03" } });
      } finally {
        await save.end();
      }
      expect(await left()).toEqual(before);
    }, 15_000);

    describe("scripts/fallback.sql, for a table that holds rows", () => {
      const moveThem = () => client.query(readFileSync("scripts/fallback.sql", "utf8"));
      const days = async () =>
        (
          await client.query(
            `select user_id, local_date::text as date, weight_kg, steps, updated_at::text as at
             from daily_checkins order by user_id, local_date`
          )
        ).rows;

      it("moves the latest weight of each day, in kilograms, to the day where the person was", async () => {
        // Without a time zone it is Lisbon: 23:30 UTC in July is the next day there.
        await log(client, vera, 81, "2026-07-01 08:00");
        await log(client, vera, 80.5, "2026-07-01 20:00");
        await log(client, vera, 80.25, "2026-07-01 23:30");
        // In New York it is still the day before.
        await log(client, rui, 200, "2026-07-02 03:00", "lbs");

        await moveThem();
        const moved = [
          { user_id: vera, date: "2026-07-01", weight_kg: "80.50", steps: null, at: "2026-07-01 20:00:00" },
          { user_id: vera, date: "2026-07-02", weight_kg: "80.25", steps: null, at: "2026-07-01 23:30:00" },
          { user_id: rui, date: "2026-07-01", weight_kg: "90.72", steps: null, at: "2026-07-02 03:00:00" },
        ];
        expect(await days()).toEqual(moved);

        await moveThem();
        expect(await days()).toEqual(moved);

        await expect(apply()).rejects.toMatchObject(HOLDS_ROWS);
        await client.query("delete from body_weight_logs");
        await apply();
        expect(await days()).toEqual(moved);
      });

      it("never replaces a weight, and keeps what else is in the day", async () => {
        await client.query(
          `insert into daily_checkins (user_id, local_date, weight_kg, steps, updated_at) values
             ($1, '2026-07-01', 79, 5000, '2026-07-01 21:00'),
             ($1, '2026-07-02', null, 6000, '2026-07-02 21:00'),
             ($1, '2026-07-03', null, 7000, '2026-07-03 06:00')`,
          [vera]
        );
        for (const day of ["01", "02", "03"]) await log(client, vera, 80.5, `2026-07-${day} 10:00`);

        await moveThem();
        const own = { user_id: vera, weight_kg: "80.50" };
        expect(await days()).toEqual([
          { ...own, date: "2026-07-01", weight_kg: "79.00", steps: 5000, at: "2026-07-01 21:00:00" },
          { ...own, date: "2026-07-02", steps: 6000, at: "2026-07-02 21:00:00" },
          { ...own, date: "2026-07-03", steps: 7000, at: "2026-07-03 10:00:00" },
        ]);
      });

      it("moves nothing when a weight is outside what a check-in takes", async () => {
        await log(client, rui, 80.5, "2026-07-01 10:00");
        await log(client, vera, 401, "2026-07-01 10:00");
        await expect(moveThem()).rejects.toMatchObject({
          code: "23514",
          constraint: "daily_checkins_range_check",
        });
        await client.query("rollback");
        expect(await days()).toEqual([]);
        expect(await logs()).toHaveLength(2);
      });
    });
  });
});
