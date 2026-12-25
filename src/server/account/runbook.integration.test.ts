import { readFileSync } from "node:fs";

import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { appRouter } from "@/server/api/root";
import { createWorld, type Person } from "@/server/coaching/testing/world";
import { ownDatabase } from "@/test/scratch-database";
import { createTestContext } from "@/test/server-context";
import { compare, snapshot, type Snapshot } from "./testing/rows";

/** The block of the runbook that an operator runs after a restore. */
const [, script] = /```sql\n([\s\S]*?)```/.exec(
  readFileSync("docs/runbooks/account-deletion.md", "utf8")
)!;
const COPY = "\\copy gone from 'deleted-accounts.csv' csv";

const NO_CHANGE = { removed: [], added: [], changed: [] };

/** Every table as it was, as a restore leaves it. */
const restore = async (pool: Pool, backup: Snapshot) => {
  const client = await pool.connect();
  try {
    // Without the keys and the triggers, as pg_restore loads its data.
    await client.query("begin; set local session_replication_role = replica");
    for (const [table, rows] of backup) {
      await client.query(`delete from "${table}"`);
      await client.query(
        `insert into "${table}" select * from jsonb_populate_recordset(null::"${table}", $1)`,
        [JSON.stringify([...rows.values()])]
      );
    }
    await client.query("commit");
  } finally {
    client.release(true);
  }
};

describe.skipIf(!process.env.TEST_DATABASE_URL)("the runbook of a restored backup", () => {
  let own: Awaited<ReturnType<typeof ownDatabase>>;
  beforeAll(async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    own = await ownDatabase(`account_restore_${process.pid}`);
  }, 60_000);
  afterAll(async () => {
    vi.restoreAllMocks();
    await own?.remove();
  });

  it("removes what the app removed, and stops for a coach who has a client", async () => {
    const { db, pool } = own;
    const world = createWorld(db, "cd000000");
    const { person, athleteIds } = world;
    await world.seed();
    await world.seedAthletes();
    // Someone who stays trains with the exercise of someone who goes.
    await pool.query(
      `insert into template_exercises (template_id, exercise_id, order_index, sets, mode, reps_min, reps_max)
        values ($1, $2, 7, 1, 'Reps', 5, 8)`,
      [athleteIds.sibling.templateId, athleteIds.client.exerciseId]
    );
    await pool.query("update exercises set is_custom = null where id = $1", [
      athleteIds.client.exerciseId,
    ]);
    await pool.query(
      "insert into verification_tokens values ('solo@cd000000.invalid', 'theirs', now())"
    );
    // A former client whose templates do not hold on to the coaching.
    await pool.query(
      `update workout_templates set coach_relationship_id = null where coach_relationship_id in
        (select id from coaching_relationships where coach_id = $1)`,
      [person.coachEnded]
    );
    const backup = await snapshot(pool);
    // `coachOther` may go once their only client has.
    const gone: Person[] = ["client", "solo", "otherClient", "coachOther", "coachNone"];
    for (const name of gone) {
      const context = createTestContext({ db, userId: person[name] });
      await appRouter.createCaller(context).account.delete();
    }
    const deleted = await snapshot(pool);

    const records = [...deleted.get("deleted_accounts")!.values()].map(
      (row) => `('${String(row.user_id)}', '${String(row.deleted_at)}')`
    );
    // As psql does: an error leaves the transaction, and the end of the session undoes it.
    const run = async (rows: string[]) => {
      expect(script).toContain(COPY);
      const client = await pool.connect();
      try {
        await client.query(script.replace(COPY, `insert into gone values ${rows.join(", ")};`));
      } finally {
        client.release(true);
      }
    };
    await restore(pool, backup);
    expect(compare(backup, await snapshot(pool))).toEqual(NO_CHANGE);

    // One with an Active client, and one with only a former client, who are both still here.
    for (const coach of [person.coachActive, person.coachEnded]) {
      await expect(run([`('${coach}', now())`])).rejects.toMatchObject({ code: "23503" });
      expect(compare(backup, await snapshot(pool))).toEqual(NO_CHANGE);
    }

    await run(records);
    expect(compare(deleted, await snapshot(pool))).toEqual(NO_CHANGE);
  }, 60_000);
});
