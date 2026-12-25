import { randomUUID } from "node:crypto";

import { Effect, Exit } from "effect";
import type { PoolClient } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { CONSENT_VERSION } from "@/lib/coaching";
import { addDays } from "@/lib/coaching/weeks";
import { createRestDispatchRepository } from "@/server/alerts/dispatch-db";
import { appRouter } from "@/server/api/root";
import { AccessError } from "@/server/coaching/access";
import { untilBlockedBy } from "@/server/coaching/testing/locks";
import {
  checkinWeekday,
  createWorld,
  currentWeek,
  START_DATE,
  type Person,
  type World,
} from "@/server/coaching/testing/world";
import { Db } from "@/server/effect/db";
import { DatabaseFailure } from "@/server/effect/errors";
import { ownDatabase } from "@/test/scratch-database";
import { createTestContext, signedInAs } from "@/test/server-context";
import { deleteAccount } from "./delete";
import { columnsWith, compare, rowsOf, snapshot } from "./testing/rows";

/** Enough to catch a lost lock most times. `RACE_ROUNDS=200` is the long run. */
const ROUNDS = Number(process.env.RACE_ROUNDS ?? 25);
const BLOCK = "cb000000";
const id = (n: number) => `${BLOCK}-0000-4000-8000-${String(n).padStart(12, "0")}`;

describe.skipIf(!process.env.TEST_DATABASE_URL)("deleting an account during other writes", () => {
  let own: Awaited<ReturnType<typeof ownDatabase>>;
  let world: World;

  beforeAll(async () => {
    own = await ownDatabase(`account_races_${process.pid}`);
    world = createWorld(own.db, BLOCK);
  }, 60_000);
  const seed = async () => {
    await own.pool.query("truncate deleted_accounts");
    await world.seed();
    await world.seedAthletes();
  };
  beforeEach(async () => {
    for (const method of ["info", "error", "warn"] as const) {
      vi.spyOn(console, method).mockImplementation(() => {});
    }
    await seed();
  }, 60_000);
  afterEach(() => vi.restoreAllMocks());
  afterAll(() => own?.remove());

  const as = (name: Person) =>
    appRouter.createCaller(createTestContext({ db: own.db, userId: world.person[name] }));

  /** A transaction of someone else, one statement at a time. */
  const other = async <A>(
    work: (statement: PoolClient["query"], pid: number) => Promise<A>
  ): Promise<A> => {
    const client = await own.pool.connect();
    try {
      await client.query("begin");
      const { rows } = await client.query("select pg_backend_pid() as pid");
      const result = await work(client.query.bind(client) as PoolClient["query"], rows[0].pid);
      await client.query("commit");
      return result;
    } catch (error) {
      await client.query("rollback");
      throw error;
    } finally {
      client.release();
    }
  };

  const expectGone = async (name: Person) => {
    const all = await snapshot(own.pool);
    expect(all.get("users")!.has(world.person[name])).toBe(false);
    expect(all.get("deleted_accounts")!.has(world.person[name])).toBe(true);
  };

  /** Schedules a rest that is due now, for a device that takes alerts. */
  const withRest = async (name: Person) => {
    const { templateId, deviceId, subscriptionId } = world.athleteIds[name];
    const workout = await as(name).session.start({ templateId, deviceId });
    const setId = workout.occurrences[0].sets[0].id;
    const rest = { restId: randomUUID(), token: randomUUID() };
    await own.pool.query(
      `insert into rest_periods (id, token, session_id, current_set_id, status, due_at,
          controller_epoch, next_exercise_name, next_set_number, next_set_count, next_mode,
          next_reps_min, next_reps_max)
        values ($1, $2, $3, $4, 'Scheduled', now(), $5, 'Next', 1, 1, 'Reps', 5, 8)`,
      [rest.restId, rest.token, workout.id, setId, workout.controllerEpoch]
    );
    await own.pool.query(
      "update push_subscriptions set readiness_passed_at = now(), installed = true, revoked_at = null where id = $1",
      [subscriptionId]
    );
    return { workout, rest };
  };

  describe("in a fixed order", () => {
    /**
     * Everything the deletion locks, in its order. Each kind has two rows, and the one
     * with the lower id is the later one in its table, so a query without an order takes
     * them the other way round.
     */
    const inOrder = async () => {
      const { client } = world.person;
      const { pool } = own;
      const { workout } = await withRest("client");
      await pool.query(
        "insert into exercises (id, user_id, name, muscle_group) values ($1, $2, 'Low', 'back')",
        [id(1), client]
      );
      await pool.query(
        `insert into rest_periods (id, session_id, status, due_at, controller_epoch)
          values ($1, $2, 'Fired', now(), 1)`,
        [id(1), workout.id]
      );
      const kinds = [
        ["coaching_relationships", "client_id = $1"],
        ["workout_templates", "user_id = $1"],
        ["exercises", "user_id = $1"],
        ["workout_sessions", "user_id = $1"],
        ["rest_periods", "session_id in (select id from workout_sessions where user_id = $1)"],
      ];
      const chain: { table: string; id: string }[] = [];
      for (const [table, where] of kinds) {
        const { rows } = await pool.query<{ id: string }>(
          `select id from ${table} where ${where} order by id`,
          [client]
        );
        expect(rows.length, table).toBeGreaterThan(1);
        // An update writes the row again, behind the others.
        for (const row of [...rows].reverse()) {
          await pool.query(`update ${table} set id = id where id = $1`, [row.id]);
        }
        chain.push(...rows.map(({ id }) => ({ table, id })));
      }
      return [...chain, { table: "users", id: client }];
    };

    it("takes its locks in the order of every other write, so none waits in a circle", async () => {
      const length = (await inOrder()).length;
      const problems: string[] = [];
      for (let held = 0; held < length; held++) {
        await seed();
        const chain = await inOrder();
        const deletion = await other(async (query, pid) => {
          await query("set local lock_timeout = '300ms'");
          const lock = ({ table, id }: (typeof chain)[number]) =>
            // A new row of theirs holds the user with this lock.
            query(
              `select id from ${table} where id = $1 for ${table === "users" ? "key share" : "update"}`,
              [id]
            );
          await lock(chain[held]);
          const deletion = as("client").account.delete();
          await untilBlockedBy(own.pool, pid);
          for (const next of chain.slice(held + 1)) {
            try {
              await query("savepoint next");
              await lock(next);
            } catch {
              await query("rollback to next");
              problems.push(`${chain[held].table} ${held} then ${next.table} ${chain.indexOf(next)}`);
            }
          }
          return { deletion };
        });
        expect(await deletion.deletion).toEqual({ ok: true });
      }
      expect(problems).toEqual([]);
    }, 60_000);

    it("starts again after a deadlock, which stops nobody else", async () => {
      const { templateId, coachedTemplateId } = world.athleteIds.client;
      const deletion = await other(async (query, pid) => {
        const lock = (id: string) =>
          query("select id from workout_templates where id = $1 for share", [id]);
        // The deletion takes them by id, so it holds the first and waits for this one.
        await lock(coachedTemplateId);
        const deletion = as("client").account.delete();
        await untilBlockedBy(own.pool, pid);
        await lock(templateId);
        return { deletion };
      });
      expect(await deletion.deletion).toEqual({ ok: true });
      await expectGone("client");
    }, 20_000);

    it("tries four times, and then says that the server is busy", async () => {
      let tries = 0;
      const deadlock = new DatabaseFailure({ sqlState: "40P01", cause: null });
      const db = {
        transaction: () => Effect.suspend(() => (tries++, Effect.fail(deadlock))),
      } as unknown as Db["Service"];
      const exit = await Effect.runPromiseExit(
        deleteAccount(signedInAs(world.person.solo)).pipe(Effect.provideService(Db, db))
      );
      expect(tries).toBe(4);
      expect(exit).toEqual(
        Exit.fail(new AccessError({ code: "WRITE_BUSY", message: "WRITE_BUSY" }))
      );
    });

    it("gives up after five seconds, and has changed nothing", async () => {
      const before = await snapshot(own.pool);
      await other(async (query) => {
        await query("select id from coaching_relationships where id = $1 for update", [
          world.relationship.active,
        ]);
        await expect(as("client").account.delete()).rejects.toMatchObject({
          code: "SERVICE_UNAVAILABLE",
          cause: { code: "WRITE_BUSY" },
        });
      });
      expect(compare(before, await snapshot(own.pool))).toEqual({
        removed: [],
        added: [],
        changed: [],
      });
    }, 20_000);

    it("removes an exercise that they add at the same moment", async () => {
      const deletion = await other(async (query, pid) => {
        await query(
          "insert into exercises (user_id, name, muscle_group) values ($1, 'Raced', 'back')",
          [world.person.solo]
        );
        const deletion = as("solo").account.delete();
        await untilBlockedBy(own.pool, pid);
        return { deletion };
      });
      expect(await deletion.deletion).toEqual({ ok: true });
      expect(await columnsWith(own.pool, ["Raced"])).toEqual([]);
    });

    it("removes an invite that a coach makes at the same moment", async () => {
      const deletion = await other(async (query, pid) => {
        await query(
          `insert into coaching_relationships
              (coach_id, client_label, start_date, checkin_weekday, invite_token_hash, invite_expires_at)
            values ($1, 'Raced', $2, 1, $3, now())`,
          [world.person.coachNone, START_DATE, "a".repeat(64)]
        );
        const deletion = as("coachNone").account.delete();
        await untilBlockedBy(own.pool, pid);
        return { deletion };
      });
      expect(await deletion.deletion).toEqual({ ok: true });
      expect(await columnsWith(own.pool, ["Raced"])).toEqual([]);
    });

    it("refuses a coach whose first client accepts at the same moment", async () => {
      const coach = as("coachNone");
      const invite = await coach.coach.invites.create({
        label: "First",
        startDate: START_DATE,
        checkinWeekday: 1,
      });
      const deletion = await other(async (query, pid) => {
        await query(
          `update coaching_relationships set status = 'Active', client_id = $2, time_zone = 'UTC',
              consent_version = $3, consented_at = now(), accepted_at = now(),
              invite_token_hash = null, invite_expires_at = null
            where id = $1`,
          [invite.relationshipId, world.person.solo, CONSENT_VERSION]
        );
        const deletion = coach.account.delete().catch((error: unknown) => error);
        await untilBlockedBy(own.pool, pid);
        return { deletion };
      });
      expect(await deletion.deletion).toMatchObject({ cause: { code: "COACH_HAS_CLIENTS" } });
    });
  });

  describe("in any order", () => {
    const tally = () => {
      const seen: Record<string, number> = {};
      const soon = (ms: number) => new Promise((r) => setTimeout(r, Math.random() * ms));
      /** Runs the call within a few milliseconds of the others. */
      const note = async (what: string, call: () => Promise<unknown>) => {
        await soon(14);
        const outcome = await call().then(
          () => "ok",
          (error: { code?: string; cause?: { code?: string } }) =>
            error.code === "INTERNAL_SERVER_ERROR"
              ? error.code
              : `${error.code} ${error.cause?.code}`
        );
        const line = `${what}: ${outcome}`;
        seen[line] = (seen[line] ?? 0) + 1;
      };
      return { seen, note, soon };
    };
    const line = (seen: Record<string, number>, what: string) =>
      Object.keys(seen).filter((one) => one.startsWith(what));

    it("fails nobody else's save, and brings nothing back", async () => {
      const { seen, note, soon } = tally();
      const { person, athleteIds, relationship } = world;
      const ids = athleteIds.client;
      const clientId = person.client;
      const item = {
        exerciseId: ids.exerciseId,
        orderIndex: 0,
        sets: 1,
        mode: "Reps" as const,
        repsMin: 5,
        repsMax: 8,
      };
      for (let round = 0; round < ROUNDS; round++) {
        if (round > 0) await seed();
        const [client, { coach }] = [as("client"), as("coachActive")];
        const weekStart = addDays(currentWeek("active"), -7);
        const { version } = await coach.reviews.week({ clientId, date: weekStart });
        const templateId = ids.coachedTemplateId;
        const { updatedAt } = await coach.programme.get({ clientId, templateId });
        const { workout, rest } = await withRest("client");
        const secondDevice = randomUUID();
        await client.device.register({ deviceId: secondDevice, label: "Second" });
        const now = new Date(Date.now() + 1_000);
        const review = { clientId, weekStart, was: "", text: "Text" };
        const outsider = await snapshot(own.pool).then((all) =>
          rowsOf(own.pool, all, person.otherClient)
        );

        await Promise.all([
          note("DELETE", () => client.account.delete()),
          note("coach mark", () => coach.reviews.mark({ ...review, version })),
          note("coach draft", () => coach.reviews.saveDraft(review)),
          note("coach programme", () =>
            coach.programme.update({
              clientId,
              templateId,
              updatedAt: updatedAt.toISOString(),
              data: { exercises: [item] },
            })
          ),
          note("coach new programme", () =>
            coach.programme.create({
              clientId,
              data: { name: "New", dayNumber: 1, exercises: [item] },
            })
          ),
          note("coach targets", () =>
            coach.clients.setTargets({
              clientId,
              effectiveFrom: currentWeek("active"),
              values: {
                steps: 1,
                caloriesKcal: 1,
                proteinG: 1,
                carbsG: 1,
                fatG: 1,
                sleepHours: 1,
                cardioMinutesWeek: 1,
                workoutsWeek: 1,
                waterL: 1,
              },
            })
          ),
          note("coach reinvite", () =>
            as("coachEnded").coach.invites.reinvite({
              relationshipId: relationship.ended,
              startDate: START_DATE,
            })
          ),
          ...(round % 4 === 0
            ? [note("coach end", () => coach.clients.end({ clientId }))]
            : []),
          note("push", () =>
            createRestDispatchRepository(own.db).withCurrentAlert({ ...rest, now }, async () => {
              await soon(60);
              return { status: "accepted" } as never;
            })
          ),
          note("own week", () =>
            client.checkin.saveWeek({
              weekStart,
              adherence: 1,
              hunger: 1,
              sleepQuality: 1,
              energy: 1,
              stress: 1,
              drive: 1,
              summary: "Text",
            })
          ),
          note("own day", () =>
            client.checkin.saveDay({
              date: new Date().toISOString().slice(0, 10),
              values: { weightKg: 80, steps: 1 },
            } as never)
          ),
          note("own accept", () =>
            client.coaching.invite.accept({
              token: world.token("invitedOpen"),
              startDate: START_DATE,
              checkinWeekday: checkinWeekday("invitedOpen"),
              consentVersion: CONSENT_VERSION,
              locale: "pt-PT",
              timeZone: "Europe/Lisbon",
            })
          ),
          note("second device takes over", () =>
            client.device.replaceLostDevice({
              sessionId: workout.id,
              nextDeviceId: secondDevice,
              controllerEpoch: workout.controllerEpoch,
              confirmUnsyncedDataLoss: true,
            })
          ),
          // From the device that has the workout, while the other one takes it over.
          note("command", () =>
            client.session.command({
              operationId: randomUUID(),
              sessionId: workout.id,
              deviceId: ids.deviceId,
              controllerEpoch: workout.controllerEpoch,
              expectedRevision: workout.revision,
              command: { type: "End" },
            })
          ),
          note("new device", () =>
            client.device.register({ deviceId: randomUUID(), label: "Third" })
          ),
          note("new exercise", () =>
            client.exercise.create({ name: `${BLOCK}-raced`, muscleGroup: "back" } as never)
          ),
          note("own template", () =>
            client.template.create({ name: "Mine", dayNumber: 1, exercises: [item] })
          ),
        ]);

        const all = await snapshot(own.pool);
        await expectGone("client");
        expect(await columnsWith(own.pool, [`${BLOCK}-raced`, `client@${BLOCK}`])).toEqual([]);
        const events = [...all.get("delivery_events")!.values()];
        expect(events.filter((e) => !e.rest_period_id && !e.readiness_attempt_id)).toEqual([]);
        expect(await rowsOf(own.pool, all, person.otherClient)).toEqual(outsider);
      }
      if (process.env.RACE_ROUNDS) console.log(seen);
      expect(seen["DELETE: ok"]).toBe(ROUNDS);
      // Their own devices may get an error once they are gone. A coach and a push may not.
      expect(Object.keys(seen).filter((one) => /^(coach|push).*INTERNAL/.test(one))).toEqual([]);
      expect(seen["push: ok"]).toBe(ROUNDS);
      // Both sides won now and then, or this proves nothing.
      for (const what of ["coach mark", "coach programme", "command"]) {
        expect(line(seen, what).length, what).toBeGreaterThan(1);
      }
    }, 120_000);

    it("lets a coach go or lets their first client in, never half of each", async () => {
      const { seen, note } = tally();
      for (let round = 0; round < ROUNDS; round++) {
        if (round > 0) await seed();
        const coach = as("coachNone");
        const { token } = await coach.coach.invites.create({
          label: "First",
          startDate: START_DATE,
          checkinWeekday: 1,
        });
        await Promise.all([
          note("DELETE", () => coach.account.delete()),
          note("accept", () =>
            as("solo").coaching.invite.accept({
              token,
              startDate: START_DATE,
              checkinWeekday: 1,
              consentVersion: CONSENT_VERSION,
              locale: "pt-PT",
              timeZone: "Europe/Lisbon",
            })
          ),
        ]);
      }
      const {
        "DELETE: ok": deleted = 0,
        "accept: NOT_FOUND INVITE_NOT_VALID": late = 0,
        "DELETE: CONFLICT COACH_HAS_CLIENTS": refused = 0,
        "accept: ok": accepted = 0,
        ...rest
      } = seen;
      expect(rest).toEqual({});
      expect([deleted + refused, deleted, refused]).toEqual([ROUNDS, late, accepted]);
    }, 60_000);
  });
});
