import { randomUUID } from "node:crypto";

import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  coachingRelationships,
  exercises,
  sessionExercises,
  templateExercises,
  verificationTokens,
} from "@/lib/db/schema";
import { createRestDispatchRepository } from "@/server/alerts/dispatch-db";
import { appRouter } from "@/server/api/root";
import {
  createWorld,
  START_DATE,
  type Person,
  type World,
} from "@/server/coaching/testing/world";
import { ownDatabase } from "@/test/scratch-database";
import { createTestContext } from "@/test/server-context";
import { columnsWith, compare, rowsOf, snapshot } from "./testing/rows";

const BLOCK = "ca000000";
const target = { mode: "Reps", repsMin: 5, repsMax: 8 } as const;

describe.skipIf(!process.env.TEST_DATABASE_URL)("deleting an account", () => {
  let own: Awaited<ReturnType<typeof ownDatabase>>;
  let world: World;
  let info: ReturnType<typeof vi.spyOn>;

  beforeAll(async () => {
    own = await ownDatabase(`account_delete_${process.pid}`);
    world = createWorld(own.db, BLOCK);
  }, 60_000);
  beforeEach(async () => {
    info = vi.spyOn(console, "info").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    await own.pool.query("truncate deleted_accounts, verification_tokens");
    await world.seed();
    await world.seedAthletes();
  }, 60_000);
  afterEach(() => vi.restoreAllMocks());
  afterAll(() => own?.remove());

  const as = (name: Person) =>
    appRouter.createCaller(createTestContext({ db: own.db, userId: world.person[name] }));

  /** Three more exercises of theirs, and a sign-in link that nobody opened. */
  const addMore = async (name: Person) => {
    const { db } = own;
    const userId = world.person[name];
    const other: Person = name === "otherClient" ? "solo" : "otherClient";
    const { templateId, sessionId } = world.athleteIds[other];
    const id = { inTemplate: randomUUID(), inHistory: randomUUID(), unused: randomUUID() };
    await db.insert(exercises).values(
      Object.entries(id).map(([use, id]) => ({
        id,
        userId,
        name: use,
        muscleGroup: "back" as const,
        // Not every old row says that it is custom.
        isCustom: use === "inHistory" ? false : null,
      }))
    );
    await db
      .insert(templateExercises)
      .values({ templateId, exerciseId: id.inTemplate, orderIndex: 7, sets: 1, ...target });
    await db.insert(sessionExercises).values({
      sessionId,
      exerciseId: id.inHistory,
      exerciseName: "inHistory",
      orderIndex: 7,
      ...target,
    });
    const email = `${name}@${BLOCK}.invalid`;
    await db.insert(verificationTokens).values([
      { identifier: email, token: "theirs", expires: new Date() },
      { identifier: `x${email}`, token: "of someone else", expires: new Date() },
    ]);
    return { kept: [id.inTemplate, id.inHistory], token: `verification_tokens ${email}|theirs` };
  };

  /**
   * Deletes this person and compares every row of every table with what it was: theirs are
   * gone, nobody else's differs, and nothing in the database holds an id, a name, an
   * address or a text of theirs.
   */
  const expectGone = async (name: Person, run = () => as(name).account.delete()) => {
    const { pool } = own;
    const userId = world.person[name];
    const { kept, token } = await addMore(name);
    const before = await snapshot(pool);
    const isKept = (row: string) => kept.some((id) => row === `exercises ${id}`);
    const theirs = (await rowsOf(pool, before, userId)).filter((row) => !isKept(row));
    const all = [
      ...theirs.flatMap((row) => row.slice(row.indexOf(" ") + 1).split("|")),
      ...world.markers
        .filter(({ owner }) => owner === name)
        .flatMap(({ values }) => values.filter((value) => value.includes(BLOCK))),
    ];
    const texts = [...new Set(all)].filter((text) => text !== userId);
    expect(texts).toContain(`${name}@${BLOCK}.invalid`);
    // Or the search below would find nothing because there was nothing.
    const held = (await columnsWith(pool, texts)).map((one) => one.slice(one.indexOf(": ") + 2));
    expect(texts.filter((text) => !held.includes(text))).toEqual([]);

    expect(await run()).toEqual({ ok: true });

    const after = await snapshot(pool);
    const { removed, added, changed } = compare(before, after);
    expect(removed).toEqual([...theirs, token].sort());
    expect(added).toEqual([`deleted_accounts ${userId}`]);
    // They keep their name, which the other person sees, and never join the library.
    expect(changed.map(({ name }) => name).sort()).toEqual(
      kept.map((id) => `exercises ${id}`).sort()
    );
    for (const { from, to } of changed) {
      expect(to).toEqual({ ...from, user_id: null, is_custom: true });
    }
    // The other address ends with this one.
    expect(await columnsWith(pool, texts)).toEqual([
      `verification_tokens.identifier: ${name}@${BLOCK}.invalid`,
    ]);
    expect(await columnsWith(pool, [userId])).toEqual([`deleted_accounts.user_id: ${userId}`]);
    return { tables: new Set(removed.map((row) => row.split(" ")[0])), rows: removed.length };
  };

  it.each([
    ["someone without a coach", "solo"],
    ["an Active client", "sibling"],
    ["a client of three coaches over time", "client"],
    ["a former client", "formerClient"],
    ["a former client who is invited again", "returningClient"],
  ] as const)("removes %s and nobody else", async (_, name) => {
    const { tables } = await expectGone(name);
    expect(tables).toContain("delivery_events");
    for (const table of ["client_profiles", "weekly_checkins", "weekly_reviews", "coach_notes"]) {
      expect(tables.has(table), table).toBe(name !== "solo");
    }
  }, 60_000);

  it("removes a coach who only has open invites", async () => {
    await own.db.insert(coachingRelationships).values(
      [1, 2].map((n) => ({
        coachId: world.person.coachNone,
        clientLabel: `Label ${n}`,
        startDate: START_DATE,
        checkinWeekday: 1,
        inviteTokenHash: String(n).repeat(64),
        inviteExpiresAt: new Date(),
      }))
    );
    const { tables } = await expectGone("coachNone");
    expect(tables).toContain("coach_profiles");
    expect(tables).toContain("coaching_relationships");
  }, 60_000);

  it("removes someone in a workout, with a rest that is due and a push on its way", async () => {
    const me = as("sibling");
    const { templateId, deviceId, subscriptionId } = world.athleteIds.sibling;
    const workout = await me.session.start({ templateId, deviceId });
    const [restId, token] = [randomUUID(), randomUUID()];
    await own.pool.query(
      `insert into rest_periods (id, token, session_id, current_set_id, status, due_at,
          controller_epoch, next_exercise_name, next_set_number, next_set_count, next_mode,
          next_reps_min, next_reps_max)
        values ($1, $2, $3, $4, 'Scheduled', now(), $5, 'Next', 1, 1, 'Reps', 5, 8)`,
      [restId, token, workout.id, workout.occurrences[0].sets[0].id, workout.controllerEpoch]
    );
    await own.pool.query(
      "update push_subscriptions set readiness_passed_at = now(), installed = true, revoked_at = null where id = $1",
      [subscriptionId]
    );
    // Not before `now()` of the database.
    const now = new Date(Date.now() + 1000);
    let sent = false;
    const { tables } = await expectGone("sibling", async () => {
      let deletion: Promise<unknown> | undefined;
      const push = createRestDispatchRepository(own.db).withCurrentAlert(
        { restId, token, now },
        async () => {
          deletion = me.account.delete();
          // Longer than the second after which Postgres looks for a deadlock.
          await new Promise((resolve) => setTimeout(resolve, 1_300));
          sent = true;
          return { status: "accepted" } as never;
        }
      );
      expect(await push).toEqual({ status: "accepted" });
      return deletion as Promise<{ ok: true }>;
    });
    expect(sent).toBe(true);
    expect(tables).toContain("rest_periods");
  }, 60_000);

  it.each([
    ["only a former client", "coachEnded"],
    ["only a former client who is invited again", "coachInvited"],
    ["Active clients", "coachActive"],
  ] as const)("refuses a coach with %s, and changes nothing", async (_, name) => {
    const { db, pool } = own;
    await db
      .delete(coachingRelationships)
      .where(eq(coachingRelationships.id, world.relationship.invitedOpen));
    const before = await snapshot(pool);
    await expect(as(name).account.delete()).rejects.toMatchObject({
      code: "CONFLICT",
      cause: { code: "COACH_HAS_CLIENTS" },
    });
    expect(compare(before, await snapshot(pool))).toEqual({ removed: [], added: [], changed: [] });
    expect(info).not.toHaveBeenCalled();
  }, 60_000);

  it("writes one log line with the id, and answers a second request the same", async () => {
    const userId = world.person.solo;
    await as("solo").account.delete();
    const before = await snapshot(own.pool);
    // The device still has its cookie.
    expect(await as("solo").account.delete()).toEqual({ ok: true });
    expect(compare(before, await snapshot(own.pool))).toEqual({ removed: [], added: [], changed: [] });
    expect(info.mock.calls).toEqual([["Account deleted", { userId }]]);
  });

  it("deletes an account again that a restore brought back with its record", async () => {
    await own.pool.query("insert into deleted_accounts values ($1, '2026-12-01')", [
      world.person.solo,
    ]);
    expect(await as("solo").account.delete()).toEqual({ ok: true });
    const { rows } = await own.pool.query("select id from users where id = $1", [
      world.person.solo,
    ]);
    expect(rows).toEqual([]);
  });

  it("writes no line for a deletion that fails at the very end", async () => {
    const { pool } = own;
    // It fails while it commits, after every statement went well.
    await pool.query(`
      create function refuse_late() returns trigger language plpgsql as
        $$ begin raise exception 'too late'; end $$;
      create constraint trigger refuse_late after insert on deleted_accounts
        deferrable initially deferred for each row execute function refuse_late()`);
    try {
      const before = await snapshot(pool);
      await expect(as("solo").account.delete()).rejects.toThrow();
      expect(compare(before, await snapshot(pool))).toEqual({ removed: [], added: [], changed: [] });
      expect(info).not.toHaveBeenCalled();
    } finally {
      await pool.query("drop trigger refuse_late on deleted_accounts; drop function refuse_late");
    }
    await as("solo").account.delete();
    expect(info).toHaveBeenCalledOnce();
  });

  it("writes no record of someone who was never there", async () => {
    const unknown = appRouter.createCaller(
      createTestContext({ db: own.db, userId: world.unknown })
    );
    await expect(unknown.account.delete()).rejects.toMatchObject({
      code: "INTERNAL_SERVER_ERROR",
    });
    expect((await own.pool.query("select * from deleted_accounts")).rows).toEqual([]);
    expect(info).not.toHaveBeenCalled();
  });
});
