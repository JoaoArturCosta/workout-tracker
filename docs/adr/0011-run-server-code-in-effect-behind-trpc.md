# Run server code in Effect behind tRPC

New server modules will be written as Effect services, and an existing module will be converted in a pull request of its own just before a phase that needs it. tRPC stays the transport, and Zod inputs, Drizzle, Auth.js and the pure workout rules in `src/lib/workouts/` stay as they are. Effect puts a function's failures and the services it needs into its type, so the compiler can refuse coaching code that has no checked access, or that takes a row lock outside a transaction. The cost is a second style in the code base until the conversion is done. `effect` is imported only under `src/server/`: a lint rule and the build both refuse it anywhere else, so the browser never downloads it.

There is one runtime for the whole server, in `src/server/effect/runtime.ts`. It wraps the pool that `src/lib/db/index.ts` creates, because Auth.js uses that pool too. A request that brings its own database gets a runtime over that one, so a test cannot reach the shared pool.

## Errors

- A refusal is a `DomainError`: a tag, a `code`, a message for the user and an HTTP status that belongs to the code. The code reaches the browser as `domainErrorCode`. It cannot answer 401, which the offline queue reads as "signed out".
- Everything else is unexpected and becomes a 500 with one generic sentence: a database error nobody handled, a bug, an interruption. The offline queue tries a 500 again and blocks for good on most 4xx answers.
- `src/server/api/log-error.ts` describes an error for the log as a new object with chosen fields. A database error's message, detail and parameters can hold the athlete's values and are left out. Drizzle's query text is logged, because it holds placeholders only. If Postgres gave no answer, the driver's own fixed sentences are logged too. An error with no failed query behind it is logged with name, code, message and stack, and so is every error it wraps, so never put an athlete's value in an error message.
- This covers what a tRPC procedure throws and post-commit work that fails on a replay. It does not cover an error that escapes `/api/push/ack` or `/api/rest-alerts/dispatch`, or Auth.js, whose own logger can print the values of a failed sign-in query. A lost database connection is logged with its code and message, which hold no values.

## Transactions

- `Db.transaction` sends `begin`, `commit` and `rollback` itself on a client it owns. Drizzle's own `transaction` never releases the client when `begin` fails, and does not look at the answer to `commit`.
- Once begun, a transaction runs to its end, also when its caller is interrupted. So does each `Tx.run`.
- **A failed `Tx.run` fails the whole transaction, even when the effect catches it.** That covers a statement Postgres refused, one that never reached Postgres, and a bug in the callback. Going on would need a savepoint, which we do not offer, because a caught inner failure could then commit half of the work. For a duplicate you expect, use `onConflictDoNothing`.
- A `Tx.run` that is still running at the end rolls the transaction back and is reported as a bug. Join every fiber you fork: one that reaches its `Tx.run` only after the end dies there, and the transaction has committed without it.
- Inside a callback, await every promise and catch nothing. A promise nobody awaits can lose the statements it has not sent yet. An error the callback itself catches is noticed only if Postgres saw it, because Postgres then answers the commit with a rollback.
- After its end a transaction refuses every statement, including those of a forgotten fiber or promise. They would otherwise commit by themselves, or join the transaction of the next request on that client.
- Nesting is a bug and fails loudly. So does `Db.run` inside a transaction: it would take a second client, miss the rollback, and could wait forever for a row its own transaction locked. The one place that writes outside on purpose gets a named way to do so when the alert engine is converted.
- A read that is used both inside and outside a transaction is a plain function over `Pick<Database, "select">`, called through `Db.run` or `Tx.run`. If it called `Db.run` itself, it would compile inside a transaction and die there.
- Work that must follow the commit comes after `Db.transaction` returns.
