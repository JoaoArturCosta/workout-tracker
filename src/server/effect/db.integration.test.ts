import { eq, inArray, sql } from "drizzle-orm";
import { Cause, Data, Deferred, Effect, Exit, Fiber } from "effect";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";

import { users } from "@/lib/db/schema";
import { describeForLog } from "@/server/api/log-error";
import { createTestDatabase } from "@/test/db";
import { removeUsers } from "@/test/remove-users";
import { Db, Tx, type NoDb, type Transaction } from "./db";
import { createTestRuntime } from "./testing";

const ids = {
  a: "90000000-0000-4000-8000-000000000001",
  b: "90000000-0000-4000-8000-000000000002",
  existing: "90000000-0000-4000-8000-000000000003",
};
type Name = keyof typeof ids;
const row = (name: Name) => ({ id: ids[name], email: `${name}@transactions.test` });

class Refused extends Data.TaggedError("Refused")<{ readonly reason: string }> {}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const insert = async (tx: Pick<Transaction, "insert">, name: Name) => {
  await tx.insert(users).values(row(name));
};
/** Insert in the surrounding transaction. */
const add = (name: Name) => Effect.flatMap(Tx, (tx) => tx.run((q) => insert(q, name)));
const transaction = <A, E, R>(effect: Effect.Effect<A, E, R> & NoDb<R>) =>
  Effect.flatMap(Db, (db) => db.transaction(effect));
const readOutside = Effect.flatMap(Db, (db) =>
  db.run((q) => q.select({ id: users.id }).from(users))
);
const backendPid = Effect.flatMap(Tx, (tx) =>
  tx.run(async (q) => {
    const { rows } = await q.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
    return rows[0].pid;
  })
);

describe.skipIf(!process.env.TEST_DATABASE_URL)("Db.transaction", () => {
  // `pool` is under test. `outside` looks at the result and prepares rows.
  const { runtime, pool } = process.env.TEST_DATABASE_URL
    ? createTestRuntime()
    : ({} as ReturnType<typeof createTestRuntime>);
  const outside = process.env.TEST_DATABASE_URL
    ? createTestDatabase()
    : ({} as ReturnType<typeof createTestDatabase>);

  const clean = () => removeUsers(outside.db, Object.values(ids));
  /** The added rows that were stored. */
  const stored = async () => {
    const found = await outside.db
      .select({ id: users.id })
      .from(users)
      .where(inArray(users.id, [ids.a, ids.b]));
    return (["a", "b"] as const).filter((name) => found.some(({ id }) => id === ids[name]));
  };

  let clientsBefore: number;
  let lostClients: number;
  beforeEach(async () => {
    await clean();
    await outside.db.insert(users).values(row("existing"));
    lostClients = 0;
    const clients = await Promise.all(Array.from({ length: 5 }, () => pool.connect()));
    clients.forEach((client) => client.release());
    clientsBefore = pool.totalCount;
  });
  afterEach(() => {
    expect({
      total: pool.totalCount,
      idle: pool.idleCount,
      waiting: pool.waitingCount,
    }).toEqual({
      total: clientsBefore - lostClients,
      idle: clientsBefore - lostClients,
      waiting: 0,
    });
  });
  afterAll(async () => {
    await clean();
    await Promise.all([pool.end(), outside.pool.end()]);
  });

  const failure = async <A, E>(effect: Effect.Effect<A, E, Db>) => {
    const exit = await runtime.runPromiseExit(effect);
    if (Exit.isSuccess(exit)) throw new Error("expected a failure");
    return exit.cause;
  };

  it("commits on success", async () => {
    const result = await runtime.runPromise(transaction(Effect.as(add("a"), "done")));
    expect(result).toBe("done");
    expect(await stored()).toEqual(["a"]);
  });

  it("rolls back on a typed failure and returns it", async () => {
    const refused = new Refused({ reason: "not today" });
    // `catchTag` compiles only while the type still names the failure.
    const caught = await runtime.runPromise(
      transaction(Effect.andThen(add("a"), Effect.fail(refused))).pipe(
        Effect.catchTag("Refused", (error) => Effect.succeed(error))
      )
    );
    expect(caught).toBe(refused);
    expect(await stored()).toEqual([]);
  });

  it("rolls back on a thrown defect", async () => {
    const defect = new Error("bug");
    const cause = await failure(
      transaction(
        Effect.andThen(
          add("a"),
          Effect.sync(() => {
            throw defect;
          })
        )
      )
    );
    expect(cause.reasons).toMatchObject([{ _tag: "Die", defect }]);
    expect(await stored()).toEqual([]);
  });

  it("holds a for update lock until it ends", async () => {
    const probe = () =>
      outside.db
        .select()
        .from(users)
        .where(eq(users.id, ids.existing))
        .for("update", { noWait: true });
    await runtime.runPromise(
      transaction(
        Effect.gen(function* () {
          const tx = yield* Tx;
          yield* tx.run((q) =>
            q.select().from(users).where(eq(users.id, ids.existing)).for("update")
          );
          yield* Effect.promise(() =>
            expect(probe()).rejects.toMatchObject({ cause: { code: "55P03" } })
          );
        })
      )
    );
    expect(await probe()).toHaveLength(1);
  });

  it("finishes when the calling fiber is interrupted", async () => {
    await runtime.runPromise(
      Effect.gen(function* () {
        const started = yield* Deferred.make<void>();
        const fiber = yield* Effect.forkChild(
          transaction(
            Effect.gen(function* () {
              yield* add("a");
              yield* Deferred.succeed(started, undefined);
              yield* Effect.sleep("50 millis");
              yield* add("b");
            })
          )
        );
        yield* Deferred.await(started);
        yield* Fiber.interrupt(fiber);
      })
    );
    expect(await stored()).toEqual(["a", "b"]);
  });

  it("dies when nested", async () => {
    const cause = await failure(
      // @ts-expect-error The compiler refuses it too.
      transaction(Effect.andThen(add("a"), transaction(add("b"))))
    );
    expect(cause.reasons).toMatchObject([
      { _tag: "Die", defect: { message: "Db.transaction cannot be nested" } },
    ]);
    expect(await stored()).toEqual([]);
  });

  it("dies when Db.run is used inside", async () => {
    // @ts-expect-error The compiler refuses it too.
    const cause = await failure(transaction(Effect.andThen(add("a"), readOutside)));
    expect(cause.reasons).toMatchObject([
      { _tag: "Die", defect: { message: "Use Tx.run inside Db.transaction" } },
    ]);
    expect(await stored()).toEqual([]);
  });

  // The router writes it so: the `db` in scope needs nothing more to be used.
  it("refuses a nested transaction on the db in scope", async () => {
    const cause = await failure(
      Db.use((db) =>
        // @ts-expect-error The compiler refuses it too.
        db.transaction(Effect.andThen(add("a"), db.transaction(add("b"))))
      )
    );
    expect(cause.reasons).toMatchObject([
      { _tag: "Die", defect: { message: "Db.transaction cannot be nested" } },
    ]);
    expect(await stored()).toEqual([]);
  });

  it("refuses a Db.run on the db in scope", async () => {
    const cause = await failure(
      Db.use((db) => {
        const read = db.run((q) => q.select({ id: users.id }).from(users));
        // @ts-expect-error The compiler refuses it too.
        return db.transaction(Effect.andThen(add("a"), read));
      })
    );
    expect(cause.reasons).toMatchObject([
      { _tag: "Die", defect: { message: "Use Tx.run inside Db.transaction" } },
    ]);
    expect(await stored()).toEqual([]);
  });

  it("fails when a nested transaction was caught inside", async () => {
    const nested = Effect.catchCause(transaction(add("b")), () => Effect.void);
    // @ts-expect-error The compiler refuses it too.
    const cause = await failure(transaction(Effect.andThen(add("a"), nested)));
    expect(cause.reasons).toMatchObject([
      { _tag: "Fail", error: { cause: { message: "Db.transaction cannot be nested" } } },
    ]);
    expect(await stored()).toEqual([]);
  });

  it("fails when a Db.run inside was caught", async () => {
    const caught = Effect.catchCause(readOutside, () => Effect.void);
    // @ts-expect-error The compiler refuses it too.
    const cause = await failure(transaction(Effect.andThen(add("a"), caught)));
    expect(cause.reasons).toMatchObject([
      {
        _tag: "Fail",
        error: { cause: { message: "Use Tx.run inside Db.transaction" } },
      },
    ]);
    expect(await stored()).toEqual([]);
  });

  /** Insert a, send raw SQL, insert b. */
  const around = (raw: string) =>
    transaction(
      Effect.gen(function* () {
        const tx = yield* Tx;
        yield* add("a");
        // The callback hides an error, so that only the guard can notice.
        yield* tx.run((q) => q.execute(sql.raw(raw)).catch(() => "hidden"));
        yield* add("b");
      })
    );

  // Postgres commits what follows a raw end by itself, so it can stay stored.
  // What matters is that the caller never hears of a success.
  it.each<{ raw: string; left: Name[] }>([
    { raw: "rollback", left: ["b"] },
    { raw: "commit", left: ["a", "b"] },
    { raw: "rollback; begin", left: [] },
    { raw: "commit; begin", left: ["a"] },
    { raw: "rollback and chain", left: [] },
    { raw: "commit and chain", left: ["a"] },
    { raw: "rollback; select 1 / 0", left: ["b"] },
  ])("fails when a callback sent a raw $raw", async ({ raw, left }) => {
    const cause = await failure(around(raw));
    expect(cause.reasons).toMatchObject([
      {
        _tag: "Fail",
        error: { cause: { message: "A callback ended the transaction with raw SQL" } },
      },
    ]);
    expect(await stored()).toEqual(left);
  });

  it("commits everything after a raw begin, which Postgres ignores", async () => {
    await runtime.runPromise(around("begin"));
    expect(await stored()).toEqual(["a", "b"]);
  });

  it("fails when the commit fails", async () => {
    lostClients = 1;
    const cause = await failure(
      transaction(
        Effect.gen(function* () {
          yield* add("a");
          const tx = yield* Tx;
          // Postgres checks a deferred constraint at the commit.
          yield* tx.run(async (q) => {
            await q.execute(
              sql`create temp table twins (id int unique deferrable initially deferred)`
            );
            await q.execute(sql`insert into twins values (1), (1)`);
          });
        })
      )
    );
    expect(cause.reasons).toMatchObject([
      { _tag: "Fail", error: { _tag: "ConstraintViolation", constraint: "twins_id_key" } },
    ]);
    expect(await stored()).toEqual([]);
  });

  /** One client that sends another statement in place of the one that starts so. */
  const swapping = (start: string, replacement: string) => {
    const single = createTestRuntime({ max: 1 });
    single.pool.on("connect", (client) => {
      const query = client.query.bind(client) as (...args: unknown[]) => unknown;
      const swapped = (text: unknown, ...rest: unknown[]) =>
        query(
          typeof text === "string" && text.startsWith(start) ? replacement : text,
          ...rest
        );
      client.query = swapped as typeof client.query;
    });
    return single;
  };

  it("fails when the commit is answered with a rollback", async () => {
    // Forced, because the check before the commit already stops the known causes.
    const single = swapping("commit", "rollback");
    try {
      const exit = await single.runtime.runPromiseExit(transaction(add("a")));
      expect(exit).toMatchObject({
        cause: {
          reasons: [
            { error: { cause: { message: "Postgres rolled back instead of committing" } } },
          ],
        },
      });
      expect(await stored()).toEqual([]);
    } finally {
      await single.pool.end();
    }
  });

  it("runs nothing when begin fails", async () => {
    const single = swapping("begin", "select 1 / 0");
    try {
      const exit = await single.runtime.runPromiseExit(transaction(add("a")));
      expect(exit).toMatchObject({ cause: { reasons: [{ error: { sqlState: "22012" } }] } });
      expect(await stored()).toEqual([]);
      expect(single.pool.totalCount).toBe(0);
    } finally {
      await single.pool.end();
    }
  });

  it("reports the first of several failures", async () => {
    const cause = await failure(
      transaction(
        // Postgres refuses the second only because the first one failed.
        Effect.andThen(Effect.ignore(add("existing")), Effect.ignore(add("a")))
      )
    );
    expect(cause.reasons).toMatchObject([
      { _tag: "Fail", error: { _tag: "ConstraintViolation" } },
    ]);
  });

  it("leaves no listener on the client", async () => {
    const single = createTestRuntime({ max: 1 });
    const listeners = async () => {
      const client = await single.pool.connect();
      const count = client.listenerCount("error");
      client.release();
      return count;
    };
    try {
      const before = await listeners();
      await single.runtime.runPromise(transaction(add("a")));
      expect(await listeners()).toBe(before);
    } finally {
      await single.pool.end();
    }
  });

  it("fails when a failed statement was caught inside", async () => {
    const cause = await failure(
      transaction(Effect.andThen(add("a"), Effect.ignore(add("existing"))))
    );
    expect(cause.reasons).toMatchObject([
      {
        _tag: "Fail",
        error: { _tag: "ConstraintViolation", constraint: expect.any(String) },
      },
    ]);
    expect(await stored()).toEqual([]);
  });

  it("returns the refusal that a caught failure was turned into", async () => {
    const refused = new Refused({ reason: "taken" });
    const caught = await runtime.runPromise(
      transaction(
        Effect.andThen(
          add("a"),
          add("existing").pipe(
            Effect.catchTag("ConstraintViolation", () => Effect.fail(refused))
          )
        )
      ).pipe(Effect.catchTag("Refused", (error) => Effect.succeed(error)))
    );
    expect(caught).toBe(refused);
    expect(await stored()).toEqual([]);
  });

  it("fails when a callback hid its failed statement", async () => {
    const cause = await failure(
      transaction(
        Effect.gen(function* () {
          yield* add("a");
          const tx = yield* Tx;
          yield* tx.run((q) => insert(q, "existing").catch(() => "hidden"));
        })
      )
    );
    expect(cause.reasons).toMatchObject([
      { _tag: "Fail", error: { _tag: "DatabaseFailure" } },
    ]);
    expect(await stored()).toEqual([]);
  });

  it("fails when a bug in a callback was caught inside", async () => {
    const bug = new TypeError("bug");
    const cause = await failure(
      transaction(
        Effect.flatMap(Tx, (tx) =>
          Effect.ignore(
            tx.run(async (q) => {
              await insert(q, "a");
              throw bug;
            })
          )
        )
      )
    );
    expect(cause.reasons).toMatchObject([
      { _tag: "Fail", error: { _tag: "DatabaseFailure", cause: bug } },
    ]);
    expect(await stored()).toEqual([]);
  });

  it("fails when a statement that never reached Postgres was caught inside", async () => {
    // Drizzle calls a Date method on it while it builds the statement.
    const notADate = "2026-01-01" as unknown as Date;
    const cause = await failure(
      transaction(
        Effect.gen(function* () {
          yield* add("a");
          const tx = yield* Tx;
          yield* Effect.ignore(
            tx.run((q) => q.insert(users).values({ ...row("b"), createdAt: notADate }))
          );
        })
      )
    );
    expect(cause.reasons).toMatchObject([
      {
        _tag: "Fail",
        error: { _tag: "DatabaseFailure", sqlState: null, cause: expect.any(TypeError) },
      },
    ]);
    expect(await stored()).toEqual([]);
  });

  it("dies when a forked Tx.run is still running at the end", async () => {
    let settled = Promise.resolve();
    const cause = await failure(
      transaction(
        Effect.gen(function* () {
          const tx = yield* Tx;
          const inserted = yield* Deferred.make<void>();
          yield* Effect.forkChild(
            tx.run((q) => {
              const both = async () => {
                await insert(q, "a");
                Effect.runSync(Deferred.succeed(inserted, undefined));
                await sleep(60);
                await insert(q, "b");
              };
              const running = both();
              settled = running.catch(() => {});
              return running;
            })
          );
          yield* Deferred.await(inserted);
        })
      )
    );
    expect(cause.reasons).toMatchObject([
      {
        _tag: "Die",
        defect: { message: "Db.transaction ended while a Tx.run was still running" },
      },
    ]);
    await settled;
    expect(await stored()).toEqual([]);
  });

  it("dies when a Tx.run was forked as the last step", async () => {
    const cause = await failure(
      transaction(Effect.andThen(add("a"), Effect.forkChild(add("b"))))
    );
    expect(cause.reasons).toMatchObject([
      {
        _tag: "Die",
        defect: { message: "Db.transaction ended while a Tx.run was still running" },
      },
    ]);
    expect(await stored()).toEqual([]);
  });

  it("waits for a callback that timed out, then rolls it back", async () => {
    let finished = false;
    const cause = await failure(
      transaction(
        Effect.gen(function* () {
          const tx = yield* Tx;
          yield* Effect.timeout(
            tx.run(async (q) => {
              await insert(q, "a");
              await sleep(60);
              await insert(q, "b");
              finished = true;
            }),
            "20 millis"
          );
        })
      )
    );
    expect(finished).toBe(true);
    expect(cause.reasons).toMatchObject([
      { _tag: "Fail", error: { _tag: "TimeoutError" } },
    ]);
    expect(await stored()).toEqual([]);
  });

  it("lets a callback that timed out finish before it goes on", async () => {
    const seen = await runtime.runPromise(
      transaction(
        Effect.gen(function* () {
          const tx = yield* Tx;
          yield* Effect.ignore(
            Effect.timeout(
              tx.run(async (q) => {
                await insert(q, "a");
                await sleep(60);
                await insert(q, "b");
              }),
              "20 millis"
            )
          );
          return yield* tx.run((q) =>
            q.select({ id: users.id }).from(users).where(inArray(users.id, [ids.a, ids.b]))
          );
        })
      )
    );
    expect(seen).toHaveLength(2);
    expect(await stored()).toEqual(["a", "b"]);
  });

  it("waits for a branch whose sibling failed, then rolls it back", async () => {
    let finished = false;
    const cause = await failure(
      transaction(
        Effect.gen(function* () {
          const tx = yield* Tx;
          const slow = tx.run(async (q) => {
            await insert(q, "a");
            await sleep(60);
            await insert(q, "b");
            finished = true;
          });
          const refused = Effect.andThen(
            Effect.sleep("20 millis"),
            Effect.fail(new Refused({ reason: "sibling" }))
          );
          yield* Effect.all([slow, refused], { concurrency: "unbounded" });
        })
      )
    );
    expect(finished).toBe(true);
    expect(cause.reasons).toMatchObject([{ _tag: "Fail", error: { _tag: "Refused" } }]);
    expect(await stored()).toEqual([]);
  });

  it("refuses a statement that a failed callback left behind", async () => {
    let end = () => {};
    const ended = new Promise<void>((resolve) => (end = resolve));
    let late: Promise<void> | undefined;
    const cause = await failure(
      transaction(
        Effect.flatMap(Tx, (tx) =>
          tx.run((q) => {
            late = ended.then(() => insert(q, "a"));
            return Promise.all([insert(q, "existing"), late]);
          })
        )
      )
    );
    expect(cause.reasons).toMatchObject([
      { _tag: "Fail", error: { _tag: "ConstraintViolation" } },
    ]);
    end();
    await expect(late).rejects.toThrow();
    expect(await stored()).toEqual([]);
  });

  it("refuses a detached fiber once it has ended", async () => {
    const exit = await runtime.runPromise(
      Effect.gen(function* () {
        const ended = yield* Deferred.make<void>();
        const fiber = yield* transaction(
          Effect.forkDetach(Effect.andThen(Deferred.await(ended), add("a")))
        );
        yield* Deferred.succeed(ended, undefined);
        return yield* Fiber.await(fiber);
      })
    );
    expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause)).toBe(true);
    expect(await stored()).toEqual([]);
  });

  it("refuses a Tx.run that starts while the mark is being read", async () => {
    const single = createTestRuntime({ max: 1 });
    let lateRun: Effect.Effect<void, unknown> = Effect.void;
    let late: Exit.Exit<void, unknown> | undefined;
    single.pool.on("connect", (client) => {
      const query = client.query.bind(client) as (...args: unknown[]) => unknown;
      // Holds the mark read back until the late run has settled.
      const held = async (text: unknown, ...rest: unknown[]) => {
        if (typeof text === "string" && text.startsWith("select current_setting")) {
          late = await Effect.runPromiseExit(lateRun);
        }
        return query(text, ...rest);
      };
      client.query = held as typeof client.query;
    });
    try {
      await single.runtime.runPromise(
        transaction(
          Effect.gen(function* () {
            const tx = yield* Tx;
            lateRun = tx.run((q) => insert(q, "a"));
            yield* add("b");
          })
        )
      );
      expect(late).toMatchObject({
        cause: {
          reasons: [
            {
              _tag: "Die",
              defect: { message: "Tx.run was used after its transaction ended" },
            },
          ],
        },
      });
      expect(await stored()).toEqual(["b"]);
    } finally {
      await single.pool.end();
    }
  });

  it("keeps a detached fiber out of the next transaction on its client", async () => {
    // One client, so the second transaction must take over the first one's.
    const single = createTestRuntime({ max: 1 });
    try {
      const result = await single.runtime.runPromise(
        Effect.gen(function* () {
          const taken = yield* Deferred.make<void>();
          const first = yield* transaction(
            Effect.gen(function* () {
              const pid = yield* backendPid;
              const late = Effect.andThen(Deferred.await(taken), add("a"));
              return { pid, fiber: yield* Effect.forkDetach(late) };
            })
          );
          return yield* transaction(
            Effect.gen(function* () {
              const sameClient = (yield* backendPid) === first.pid;
              yield* Deferred.succeed(taken, undefined);
              const late = yield* Fiber.await(first.fiber);
              yield* add("b");
              return { sameClient, late };
            })
          );
        })
      );
      expect(result.sameClient).toBe(true);
      expect(Exit.isFailure(result.late) && Cause.hasDies(result.late.cause)).toBe(true);
      expect(await stored()).toEqual(["b"]);
    } finally {
      await single.pool.end();
    }
  });

  it("releases the client when the connection dies", async () => {
    lostClients = 1;
    const cause = await failure(
      transaction(
        Effect.gen(function* () {
          yield* add("a");
          const pid = yield* backendPid;
          yield* Effect.promise(() =>
            outside.pool.query("select pg_terminate_backend($1)", [pid])
          );
          // The client hears of it while no statement is running.
          yield* Effect.sleep("50 millis");
          yield* add("b");
        })
      )
    );
    expect(cause.reasons).toMatchObject([
      { _tag: "Fail", error: { _tag: "DatabaseFailure" } },
    ]);
    expect(await stored()).toEqual([]);
  });

  it("closes a client whose rollback timed out", async () => {
    // One client, so the next user would get this one with its transaction open.
    const single = createTestRuntime({ max: 1, query_timeout: 100 });
    try {
      const exit = await single.runtime.runPromiseExit(
        transaction(
          Effect.gen(function* () {
            yield* add("a");
            const tx = yield* Tx;
            // Still busy when the rollback, queued behind it, times out too.
            yield* tx.run((q) => q.execute(sql`select pg_sleep(0.4)`));
          })
        )
      );
      expect(Exit.isFailure(exit)).toBe(true);
      await sleep(400);
      const seen = await single.db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.id, ids.a));
      expect(seen).toEqual([]);
    } finally {
      await single.pool.end();
    }
  });

  it("leaves the reason for the log when the pool is used up", async () => {
    const single = createTestRuntime({ max: 1, connectionTimeoutMillis: 100 });
    const held = await single.pool.connect();
    try {
      const reason = "timeout exceeded when trying to connect";
      const query = Effect.flatMap(Db, (db) => db.run((q) => q.select().from(users)));
      const outsideTransaction = await single.runtime.runPromise(Effect.flip(query));
      expect(describeForLog(outsideTransaction)).toMatchObject({ message: reason });
      const inside = await single.runtime.runPromise(Effect.flip(transaction(add("a"))));
      expect(describeForLog(inside)).toMatchObject({
        errors: [{ name: "DatabaseFailure" }, { message: reason }],
      });
    } finally {
      held.release();
      await single.pool.end();
    }
  });

  it("does not compile a write through Db.run", () => {
    const refusedByTheCompiler = () =>
      runtime.runPromise(
        // @ts-expect-error A write needs `Tx`.
        Effect.flatMap(Db, (db) => db.run((q) => q.insert(users).values(row("a"))))
      );
    expect(refusedByTheCompiler).toBeTypeOf("function");
  });

  it("cannot be left out by a function that needs it", () => {
    // @ts-expect-error `Tx` exists only inside a transaction.
    const refusedByTheCompiler = () => runtime.runPromise(add("a"));
    expect(refusedByTheCompiler).toBeTypeOf("function");
  });
});
