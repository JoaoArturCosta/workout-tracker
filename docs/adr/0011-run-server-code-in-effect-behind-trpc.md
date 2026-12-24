# Run server code in Effect behind tRPC

New server modules will be written as Effect services, and an existing module will be converted in a pull request of its own just before a phase that needs it. tRPC stays the transport, and Zod inputs, Drizzle, Auth.js and the pure workout rules in `src/lib/workouts/` stay as they are. Effect puts a function's failures and the services it needs into its type, so the compiler can refuse coaching code that has no checked access, or that takes a row lock outside a transaction. The cost is a second style in the code base until the conversion is done. `effect` is imported only under `src/server/`: a lint rule and the build both refuse it anywhere else, so the browser never downloads it.

There is one runtime for the whole server, in `src/server/effect/runtime.ts`. It wraps the pool that `src/lib/db/index.ts` creates, because Auth.js uses that pool too. A request that brings its own database gets a runtime over that one, so a test cannot reach the shared pool.

## Errors

- A refusal is a `DomainError`: a tag, a `code`, a message for the user and an HTTP status that belongs to the code. The code reaches the browser as `domainErrorCode`. It cannot answer 401, which the offline queue reads as "signed out".
- Everything else is unexpected and becomes a 500 with one generic sentence: a database error nobody handled, a bug, an interruption. The offline queue tries a 500 again and blocks for good on most 4xx answers.
- The server logs an unexpected error as a new object with chosen fields. A database error's message, detail and parameters hold the athlete's values and are never logged. Drizzle's query text is, because it holds placeholders only.

## Transactions

- `Db.transaction` sends `begin`, `commit` and `rollback` itself on a client it owns. Drizzle's own `transaction` never releases the client when `begin` fails, and does not look at the answer to `commit`.
- Once begun, a transaction runs to its end, also when its caller is interrupted. So does each `Tx.run`.
- **A failed `Tx.run` fails the whole transaction, even when the effect catches it.** That covers a statement Postgres refused, one that never reached Postgres, and a bug in the callback. Going on would need a savepoint, which we do not offer, because a caught inner failure could then commit half of the work. For a duplicate you expect, use `onConflictDoNothing`.
- A `Tx.run` that is still running at the end rolls the transaction back and is reported as a bug. Join every fiber you fork: one that reaches its `Tx.run` only after the end dies there, and the transaction has committed without it.
- Inside a callback, await every promise and catch nothing. A promise nobody awaits can lose the statements it has not sent yet. An error the callback itself catches is noticed only if Postgres saw it, because Postgres then answers the commit with a rollback.
- After its end a transaction refuses every statement, including those of a forgotten fiber or promise. They would otherwise commit by themselves, or join the transaction of the next request on that client.
- Nesting is a bug and fails loudly. So does `Db.run` inside a transaction: it would take a second client, miss the rollback, and could wait forever for a row its own transaction locked. The one place that writes outside on purpose gets a named way to do so when the alert engine is converted.
- Work that must follow the commit comes after `Db.transaction` returns.
