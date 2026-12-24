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

/** The database outside a transaction. */
export class Db extends Context.Service<
  Db,
  {
    readonly run: <A>(
      query: (db: Database) => PromiseLike<A>
    ) => Effect.Effect<A, DatabaseError>;
    /**
     * Commits if the effect succeeds and rolls back otherwise. Once begun it
     * runs to its end, also when the caller is interrupted.
     *
     * A failed statement always fails the whole transaction, even if the effect
     * catches it. For a duplicate you expect, use `onConflictDoNothing`.
     */
    readonly transaction: <A, E, R>(
      effect: Effect.Effect<A, E, R>
    ) => Effect.Effect<A, E | DatabaseError, Exclude<R, Tx>>;
  }
>()("workout-tracker/Db") {
  static readonly layer = (db: Database) => Layer.succeed(Db, makeDb(db));
}

const attempt = <A>(run: () => PromiseLike<A>) =>
  Effect.tryPromise({ try: () => run(), catch: toDatabaseError });

const ignoreError = () => {};

const makeDb = (db: Database): Db["Service"] => ({
  run: (query) =>
    Effect.flatMap(Effect.serviceOption(Tx), (tx) =>
      Option.isSome(tx)
        ? // It would take a second client and miss the locks and the rollback.
          Effect.die(new Error("Use Tx.run inside Db.transaction"))
        : attempt(() => query(db))
    ),

  transaction: (effect) =>
    Effect.gen(function* () {
      if (Option.isSome(yield* Effect.serviceOption(Tx))) {
        return yield* Effect.die(new Error("Db.transaction cannot be nested"));
      }
      const client = yield* attempt(() => db.$client.connect());
      // The pool stops listening while a client is out, and a connection lost
      // then would be an uncaught exception. The next statement reports it.
      client.on("error", ignoreError);
      let open = true;
      let healthy = false;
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
        Effect.suspend(() =>
          open
            ? attempt(() => query(tx))
            : Effect.die(new Error("Tx.run was used after its transaction ended"))
        ).pipe(
          Effect.tapError((error) => Effect.sync(() => void (failed ??= error))),
          Effect.uninterruptible
        );
      const statement = (text: "begin" | "commit" | "rollback") =>
        attempt(() => client.query(text));

      return yield* Effect.gen(function* () {
        yield* statement("begin");
        const exit = yield* Effect.exit(Effect.provideService(effect, Tx, { run }));
        open = false;
        const end = yield* Effect.exit(
          statement(Exit.isSuccess(exit) ? "commit" : "rollback")
        );
        healthy = Exit.isSuccess(end);
        if (Exit.isFailure(exit)) return yield* exit;
        // After a failed statement Postgres answers a commit with "ROLLBACK".
        const { command } = yield* end;
        if (command !== "COMMIT") {
          return yield* Effect.fail(
            failed ??
              new DatabaseFailure({
                sqlState: null,
                cause: new Error("Postgres rolled back instead of committing"),
              })
          );
        }
        return exit.value;
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            open = false;
            client.off("error", ignoreError);
            // `true` closes a connection in an unknown state.
            client.release(!healthy);
          })
        )
      );
    }).pipe(Effect.uninterruptible),
});
