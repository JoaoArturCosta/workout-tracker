import { drizzle } from "drizzle-orm/node-postgres";
import { Context, Effect, Exit, Layer, Option } from "effect";

import type { Database } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { DatabaseFailure, toDatabaseError, type DatabaseError } from "./errors";

/**
 * Drizzle's client without its own `transaction`: that one nests with
 * savepoints, and a caught inner failure would then commit partial writes.
 */
export type Transaction = Omit<Database, "transaction" | "$client">;

/**
 * The transaction this code runs in. A function that takes a row lock, or that
 * must not run alone, needs `Tx` and so compiles only inside `Db.transaction`.
 */
export class Tx extends Context.Service<
  Tx,
  {
    readonly run: <A>(
      query: (tx: Transaction) => PromiseLike<A>
    ) => Effect.Effect<A, DatabaseError>;
  }
>()("workout-tracker/Tx") {}

/**
 * Refuses an effect that needs `Db`, because `Db` does not work inside a
 * transaction. The compiler prints the sentence.
 */
export type NoDb<R> = Db extends R ? "Use Tx.run inside a transaction" : unknown;

/**
 * The database outside a transaction. Its methods say that they need `Db`, also
 * when called on a `db` in scope, so `transaction` can refuse them inside.
 */
export class Db extends Context.Service<
  Db,
  {
    /** For reads only. A write needs `Tx`, so its caller opens a transaction. */
    readonly run: <A>(
      query: (db: Pick<Database, "select">) => PromiseLike<A>
    ) => Effect.Effect<A, DatabaseError, Db>;
    /**
     * Commits if the effect succeeds, no `Tx.run` in it failed and none is still
     * running. Rolls back otherwise. Once begun it runs to its end, also when
     * the caller is interrupted.
     *
     * A failed `Tx.run` always fails the whole transaction, even if the effect
     * catches it. So do a nested `Db.transaction`, a `Db.run` inside, and a raw
     * `rollback` or `commit`, within the limits ADR 0012 names. For a duplicate
     * you expect, use `onConflictDoNothing`. Join every fiber you fork: one
     * still in `Tx.run` at the end is a bug and dies.
     *
     * An effect that needs `Db` does not compile here, so neither does a
     * `Db.run` or a nested transaction. One that was already given its `Db`, with
     * `Effect.provideService` for instance, compiles and fails when it runs.
     */
    readonly transaction: <A, E, R>(
      effect: Effect.Effect<A, E, R> & NoDb<R>
    ) => Effect.Effect<A, E | DatabaseError, Exclude<R, Tx> | Db>;
  }
>()("workout-tracker/Db") {
  static readonly layer = (db: Database) => Layer.succeed(Db, makeDb(db));
}

const attempt = <A>(run: () => PromiseLike<A>) =>
  Effect.tryPromise({ try: () => run(), catch: toDatabaseError });

const ignoreError = () => {};

// Postgres drops a `set local` when its transaction ends, however that happens.
// A callback that sets this value itself hides a raw `rollback` or `commit`, also
// from later transactions if set for the session. Nothing detects it: see ADR 0012.
const BEGIN = "begin; set local workout_tracker.transaction = 'open'";
const READ_MARK = "select current_setting('workout_tracker.transaction', true) as mark";

/** Die, and fail the transaction too: someone may catch the defect. */
const misuse = (tx: Tx["Service"], message: string) => {
  const error = new Error(message);
  return Effect.andThen(
    Effect.ignore(tx.run(() => Promise.reject(error))),
    Effect.die(error)
  );
};

const makeDb = (db: Database): Db["Service"] => ({
  run: (query) =>
    Effect.flatMap(Effect.serviceOption(Tx), (tx) =>
      Option.isSome(tx)
        ? // It would take a second client and miss the locks and the rollback.
          misuse(tx.value, "Use Tx.run inside Db.transaction")
        : attempt(() => query(db))
    ),

  transaction: <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const outer = yield* Effect.serviceOption(Tx);
      if (Option.isSome(outer)) {
        return yield* misuse(outer.value, "Db.transaction cannot be nested");
      }
      const client = yield* attempt(() => db.$client.connect());
      // The pool stops listening while a client is out, and a connection lost
      // then would be an uncaught exception. The next statement reports it.
      client.on("error", ignoreError);
      let open = true;
      let healthy = false;
      let running = 0;
      let failed: DatabaseError | undefined;

      // A callback can leave statements behind, for instance in a Promise.all
      // that failed. After the end they would commit by themselves, or join
      // the transaction of whoever has the client next.
      const whileOpen = new Proxy(client, {
        get(target, key) {
          if (!open) throw new Error("The transaction has ended");
          const value: unknown = Reflect.get(target, key, target);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
      const tx = drizzle(whileOpen, { schema });
      const run: Tx["Service"]["run"] = (query) =>
        Effect.suspend(() => {
          if (!open) {
            return Effect.die(new Error("Tx.run was used after its transaction ended"));
          }
          running++;
          return attempt(() => query(tx)).pipe(
            Effect.tapError((error) => Effect.sync(() => void (failed ??= error))),
            Effect.ensuring(Effect.sync(() => void running--))
          );
        }).pipe(Effect.uninterruptible);
      const statement = (text: typeof BEGIN | "commit" | "rollback") =>
        attempt(() => client.query(text));
      // Also fails if a callback hid a failed statement: Postgres then refuses
      // every statement but the end.
      const checkOpen = Effect.gen(function* () {
        const { rows } = yield* attempt(() => client.query<{ mark: string }>(READ_MARK));
        if (rows[0].mark === "open") return;
        return yield* new DatabaseFailure({
          sqlState: null,
          cause: new Error("A callback ended the transaction with raw SQL"),
        });
      });

      return yield* Effect.gen(function* () {
        yield* statement(BEGIN);
        const exit = yield* Effect.exit(Effect.provideService(effect, Tx, { run }));
        // Let a fiber that was forked last start its Tx.run, so it is counted.
        yield* Effect.yieldNow;
        open = false;
        let result: Exit.Exit<A, E | DatabaseError> = Exit.isFailure(exit)
          ? exit
          : failed
            ? Exit.fail(failed)
            : running > 0
              ? Exit.die(new Error("Db.transaction ended while a Tx.run was still running"))
              : exit;
        if (Exit.isSuccess(result)) {
          const check = yield* Effect.exit(checkOpen);
          if (Exit.isFailure(check)) result = Exit.failCause(check.cause);
        }
        const end = yield* Effect.exit(
          statement(Exit.isSuccess(result) ? "commit" : "rollback")
        );
        healthy = Exit.isSuccess(end);
        if (Exit.isFailure(result)) return yield* result;
        // Postgres can answer a commit with "ROLLBACK" and no error.
        const { command } = yield* end;
        if (command !== "COMMIT") {
          return yield* new DatabaseFailure({
            sqlState: null,
            cause: new Error("Postgres rolled back instead of committing"),
          });
        }
        return result.value;
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            client.off("error", ignoreError);
            // `true` closes a connection in an unknown state.
            client.release(!healthy);
          })
        )
      );
    }).pipe(Effect.uninterruptible),
});
