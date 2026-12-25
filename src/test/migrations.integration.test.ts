import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import journal from "../../drizzle/meta/_journal.json";
import { scratchDatabase } from "./scratch-database";

// drizzle-kit writes these files. Two of its statements in 0009 were changed by hand, 0011
// has a guard in front of its drop, and 0013 begins with locks. The other tests run on a database that is there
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
    try {
      const { rows } = await client.query(
        "select count(*)::int as applied from drizzle.__drizzle_migrations"
      );
      expect(rows).toEqual([{ applied: journal.entries.length }]);
      // Supabase opens a table without row security to anyone who has its public key.
      const { rows: open } = await client.query(
        `select relname from pg_class c where relnamespace = 'public'::regnamespace and relkind = 'r'
           and (not relrowsecurity or exists (select from pg_policy where polrelid = c.oid))`
      );
      expect(open).toEqual([]);
      const { rowCount } = await client.query(
        "select from pg_class where oid = 'public.deleted_accounts'::regclass and relrowsecurity"
      );
      expect(rowCount).toBe(1);
    } finally {
      await client.end();
    }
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

  describe("the one for account deletion", () => {
    const TAG = "0013_account_deletion";
    const ana = "80000000-0000-4000-8000-000000000021";
    const [rest, readiness] = [ana.replace("21", "22"), ana.replace("21", "23")];
    let client: Client;

    beforeEach(async () => {
      await applyUntil(TAG);
      client = await connect();
      // One event of a rest, one of a readiness test, and one whose rest is gone.
      await client.query(`
        insert into users (id, email) values ('${ana}', 'ana@example.test');
        insert into workout_templates (id, user_id, name, day_number) values ('${ana}', '${ana}', 'Push', 1);
        insert into workout_sessions (id, user_id, template_id) values ('${ana}', '${ana}', '${ana}');
        insert into rest_periods (id, session_id, due_at, controller_epoch) values ('${rest}', '${ana}', now(), 1);
        insert into workout_devices (id, user_id, device_id) values ('${ana}', '${ana}', 'phone');
        insert into readiness_attempts (id, device_id, expires_at) values ('${readiness}', '${ana}', now());
        insert into delivery_events (rest_period_id, readiness_attempt_id, event_type) values
          ('${rest}', null, 'Due'), (null, '${readiness}', 'Ready'), (null, null, 'Orphan')`);
    });
    afterEach(() => client.end());

    const events = async () => {
      const { rows } = await client.query("select event_type from delivery_events order by 1");
      return rows.map(({ event_type }) => event_type);
    };
    const counts = async () => {
      const { rows: tables } = await client.query<{ name: string }>(
        "select tablename as name from pg_tables where schemaname = 'public' order by 1"
      );
      const found: Record<string, number> = {};
      for (const { name } of tables) {
        const { rows } = await client.query(`select count(*)::int as n from "${name}"`);
        found[name] = rows[0].n;
      }
      return found;
    };

    it("removes the events that belong to nothing, and no other row", async () => {
      const before = await counts();
      await apply();
      expect(await counts()).toEqual({ ...before, delivery_events: 2, deleted_accounts: 0 });
      expect(await events()).toEqual(["Due", "Ready"]);
    });

    it("lets an event go with its rest or its readiness test", async () => {
      await apply();
      await client.query("delete from rest_periods");
      expect(await events()).toEqual(["Ready"]);
      await client.query("delete from readiness_attempts");
      expect(await events()).toEqual([]);
    });

    // Without one, deleting a row reads the whole table that names it.
    it("leaves no foreign key without an index", async () => {
      await apply();
      const { rows } = await client.query(
        `select k.conrelid::regclass || '.' || a.attname as key
         from pg_constraint k join pg_attribute a on a.attrelid = k.conrelid and a.attnum = k.conkey[1]
         where k.contype = 'f' and k.connamespace = 'public'::regnamespace and not exists (
           select 1 from pg_index i
           where i.indrelid = k.conrelid and i.indkey[0] = k.conkey[1] and i.indpred is null)`
      );
      expect(rows.map(({ key }) => key)).toEqual([]);
    });

    it("gives up while a push is being sent, and changes nothing", async () => {
      const before = await counts();
      const push = await connect();
      try {
        // What the dispatch does: it holds the rest while it sends, and then notes the outcome.
        await push.query("begin");
        await push.query("select 1 from rest_periods where id = $1 for update", [rest]);
        const startedAt = Date.now();
        await expect(apply()).rejects.toMatchObject({ cause: { code: "55P03" } });
        expect(Date.now() - startedAt).toBeLessThan(4_500);
        await push.query(
          "insert into delivery_events (rest_period_id, event_type) values ($1, 'PushAccepted')",
          [rest]
        );
        await push.query("commit");
      } finally {
        await push.end();
      }
      expect(await counts()).toEqual({ ...before, delivery_events: 4 });
      await apply();
    }, 15_000);

    /** Returns once the migration waits for a lock. Other suites use the same server. */
    const applyWaits = () =>
      vi.waitFor(async () => {
        const { rows } = await client.query(
          "select 1 from pg_locks where not granted and database = (select oid from pg_database where datname = current_database())"
        );
        expect(rows).toHaveLength(1);
      });

    // Each half as the app writes it. The first already holds the person's row when the
    // second needs a table that the migration may have locked.
    it.each([
      [
        "a start",
        `select from workout_templates where id = '${ana}' for share;
         update workout_devices set last_seen_at = now() where id = '${ana}';
         insert into workout_devices (user_id, device_id) values ('${ana}', 'laptop')`,
        `insert into workout_sessions (user_id, template_id, status) values ('${ana}', '${ana}', 'Completed');
         select from rest_periods`,
      ],
      [
        "a start that ends another workout",
        `select from workout_templates where id = '${ana}' for share;
         update workout_sessions set revision = 1 where id = '${ana}';
         update rest_periods set due_at = now()`,
        `insert into workout_devices (user_id, device_id) values ('${ana}', 'laptop');
         insert into workout_sessions (user_id, template_id, status) values ('${ana}', '${ana}', 'Completed');
         select from rest_periods`,
      ],
      [
        "an accepted invite",
        `select from coaching_relationships where id = '${ana}' for update;
         update coaching_relationships set status = 'Active', client_id = '${ana}', time_zone = 'UTC', consent_version = 'x',
           consented_at = now(), accepted_at = now(), invite_token_hash = null, invite_expires_at = null where id = '${ana}'`,
        `insert into coaching_consents (relationship_id, consent_version, locale, coach_name, start_date, checkin_weekday, time_zone, consented_at)
           values ('${ana}', 'x', 'en', 'Coach', '2026-12-01', 1, 'UTC', now())`,
      ],
    ])("waits for %s that ends in time, and neither of them fails", async (_, first, second) => {
      const coach = ana.replace("21", "24");
      await client.query(`
        insert into users (id) values ('${coach}');
        insert into coach_profiles (user_id, display_name) values ('${coach}', 'Coach');
        insert into coaching_relationships (id, coach_id, client_label, start_date, checkin_weekday, invite_token_hash, invite_expires_at)
          values ('${ana}', '${coach}', 'Label', '2026-12-01', 1, 'x', now())`);
      const save = await connect();
      try {
        await save.query(`begin; ${first}`);
        const applied = apply();
        // Judged below. A deadlock can end it before that.
        applied.catch(() => {});
        await applyWaits();
        await save.query(`${second}; commit`);
        await applied;
      } finally {
        await save.end();
      }
      expect(await counts()).toMatchObject({ deleted_accounts: 0, delivery_events: 2 });
    });

    it("marks nobody as removed", async () => {
      await apply();
      const { rows } = await client.query("select id, email, removed_at from users");
      expect(rows).toEqual([{ id: ana, email: "ana@example.test", removed_at: null }]);
    });

    it("waits for a push that ends in time, and neither of them fails", async () => {
      const push = await connect();
      try {
        await push.query("begin");
        await push.query("select 1 from rest_periods where id = $1 for update", [rest]);
        const applied = apply();
        await vi.waitFor(async () => {
          // Of this database only: other suites use the same server.
          const { rows } = await client.query(
            "select 1 from pg_locks where not granted and relation = 'rest_periods'::regclass and database = (select oid from pg_database where datname = current_database())"
          );
          expect(rows).toHaveLength(1);
        });
        await push.query(
          "insert into delivery_events (rest_period_id, event_type) values ($1, 'PushAccepted')",
          [rest]
        );
        await push.query("commit");
        await applied;
      } finally {
        await push.end();
      }
      expect(await events()).toEqual(["Due", "PushAccepted", "Ready"]);
    });
  });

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
    /** Returns once something waits for a lock on the table. `on` must be free to look. */
    const waitsForTheTable = (on: Client) =>
      vi.waitFor(async () => {
        const { rows } = await on.query(
          "select 1 from pg_locks where not granted and relation = 'body_weight_logs'::regclass"
        );
        expect(rows).toHaveLength(1);
      });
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
        await waitsForTheTable(client);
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

    describe("scripts/move-body-weight-logs.sql, for a table that holds rows", () => {
      /** Runs the script, and answers the two lists it prints. It does not commit. */
      const moveThem = async () => {
        const results = (await client.query(
          readFileSync("scripts/move-body-weight-logs.sql", "utf8")
        )) as unknown as { rows: object[] }[];
        const [moved, notUsed] = results.slice(-2).map(({ rows }) => rows);
        return { moved, notUsed };
      };
      const commit = () => client.query("commit");
      const days = async (on = client) =>
        (
          await on.query(
            `select user_id, local_date::text as date, weight_kg, steps, updated_at::text as at
             from daily_checkins order by user_id, local_date`
          )
        ).rows;

      it("moves the last weight of each day, in kilograms, to the day where the person was", async () => {
        // Without a time zone it is Lisbon: 23:30 UTC in July is the next day there.
        await log(client, vera, 81, "2026-07-01 08:00");
        await log(client, vera, 80.5, "2026-07-01 20:00");
        await log(client, vera, 80.25, "2026-07-01 23:30");
        // In New York it is still the day before.
        await log(client, rui, 200, "2026-07-02 03:00", "lbs");

        const printed = await moveThem();
        await commit();
        expect(await days()).toEqual([
          { user_id: vera, date: "2026-07-01", weight_kg: "80.50", steps: null, at: "2026-07-01 20:00:00" },
          { user_id: vera, date: "2026-07-02", weight_kg: "80.25", steps: null, at: "2026-07-01 23:30:00" },
          { user_id: rui, date: "2026-07-01", weight_kg: "90.72", steps: null, at: "2026-07-02 03:00:00" },
        ]);
        expect(printed).toEqual({
          moved: [
            { user_id: vera, day: "2026-07-01", moved: "80.50 kg", logged_at: "2026-07-01 20:00:00", day_has: "80.50" },
            { user_id: vera, day: "2026-07-02", moved: "80.25 kg", logged_at: "2026-07-01 23:30:00", day_has: "80.25" },
            { user_id: rui, day: "2026-07-01", moved: "200.00 lbs", logged_at: "2026-07-02 03:00:00", day_has: "90.72" },
          ],
          // It is deleted, so it must be here to be seen.
          notUsed: [
            { user_id: vera, day: "2026-07-01", not_used: "81.00 kg", logged_at: "2026-07-01 08:00:00", day_has: "80.50" },
          ],
        });
        expect(await logs()).toEqual([]);
        await apply();
        expect(await left()).toMatchObject({ table: false });
      });

      it("never replaces a weight, prints the log it did not use, and keeps the rest of the day", async () => {
        await client.query(
          `insert into daily_checkins (user_id, local_date, weight_kg, steps, updated_at) values
             ($1, '2026-07-01', 79, 5000, '2026-07-01 21:00'),
             ($1, '2026-07-02', null, 6000, '2026-07-02 21:00'),
             ($1, '2026-07-03', null, 7000, '2026-07-03 06:00')`,
          [vera]
        );
        for (const day of ["01", "02", "03"]) await log(client, vera, 80.5, `2026-07-${day} 10:00`);

        const { moved, notUsed } = await moveThem();
        await commit();
        const own = { user_id: vera, weight_kg: "80.50" };
        expect(await days()).toEqual([
          { ...own, date: "2026-07-01", weight_kg: "79.00", steps: 5000, at: "2026-07-01 21:00:00" },
          { ...own, date: "2026-07-02", steps: 6000, at: "2026-07-02 21:00:00" },
          { ...own, date: "2026-07-03", steps: 7000, at: "2026-07-03 10:00:00" },
        ]);
        expect(moved).toHaveLength(2);
        expect(notUsed).toEqual([
          { user_id: vera, day: "2026-07-01", not_used: "80.50 kg", logged_at: "2026-07-01 10:00:00", day_has: "79.00" },
        ]);
      });

      it("saves nothing until the person commits", async () => {
        await log(client, vera, 80.5, "2026-07-01 10:00");
        const other = await connect();
        try {
          expect((await moveThem()).moved).toHaveLength(1);
          expect(await days(other)).toEqual([]);
        } finally {
          await other.end();
        }
        await client.query("rollback");
        expect(await days()).toEqual([]);
        expect(await logs()).toEqual([{ weight: "80.50" }]);
      });

      it("keeps a log that is written after it started, for a second run", async () => {
        await log(client, vera, 80.5, "2026-07-01 10:00");
        const late = await connect();
        try {
          await moveThem();
          const saved = log(late, vera, 75, "2026-07-02 10:00");
          await waitsForTheTable(client);
          await commit();
          await saved;
        } finally {
          await late.end();
        }
        expect(await logs()).toEqual([{ weight: "75.00" }]);
        await expect(apply()).rejects.toMatchObject(HOLDS_ROWS);

        await moveThem();
        await commit();
        await apply();
        expect((await days()).map(({ weight_kg }) => weight_kg)).toEqual(["80.50", "75.00"]);
      });

      it("moves a log that is being saved while it starts", async () => {
        const [save, watch] = [await connect(), await connect()];
        try {
          await save.query("begin");
          await log(save, vera, 80.5, "2026-07-01 10:00");
          const moving = moveThem();
          await waitsForTheTable(watch);
          await save.query("commit");
          expect((await moving).moved).toHaveLength(1);
          await commit();
        } finally {
          await save.end();
          await watch.end();
        }
        expect(await days()).toMatchObject([{ weight_kg: "80.50" }]);
        expect(await logs()).toEqual([]);
      });

      it("does not put back a weight that the person cleared after the first run", async () => {
        await log(client, vera, 80.5, "2026-07-01 10:00");
        await moveThem();
        await commit();
        await client.query("update daily_checkins set weight_kg = null");

        expect(await moveThem()).toEqual({ moved: [], notUsed: [] });
        await commit();
        expect(await days()).toMatchObject([{ date: "2026-07-01", weight_kg: null }]);
      });

      it("moves nothing when a weight is outside what a check-in takes", async () => {
        await log(client, rui, 80.5, "2026-07-01 10:00");
        await log(client, vera, 401, "2026-07-01 10:00");
        await expect(moveThem()).rejects.toMatchObject({
          code: "23514",
          constraint: "daily_checkins_range_check",
        });
        // Postgres turns this into a rollback.
        await commit();
        expect(await days()).toEqual([]);
        expect(await logs()).toHaveLength(2);
      });
    });
  });
});
