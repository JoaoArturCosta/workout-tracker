import { inspect } from "node:util";

import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { DrizzleQueryError } from "drizzle-orm/errors";
import { drizzle } from "drizzle-orm/node-postgres";
import { Cause, Effect } from "effect";
import { Pool } from "pg";
import { afterEach, expect, it, vi } from "vitest";

import type { Database } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { logServerError } from "@/server/api/log-error";
import { createTRPCRouter, publicProcedure } from "@/server/api/trpc";
import { createTestContext } from "@/test/server-context";
import { Db, Tx } from "./db";
import { DomainError, toDatabaseError, type DatabaseError } from "./errors";
import { runProcedure } from "./trpc";

class ExampleError extends DomainError("ExampleError", {
  BAD: "BAD_REQUEST",
  FORBIDDEN: "FORBIDDEN",
  MISSING: "NOT_FOUND",
  TAKEN: "CONFLICT",
  EARLY: "PRECONDITION_FAILED",
}) {}

const databaseError = (fields: object) =>
  toDatabaseError(
    new DrizzleQueryError(
      "insert into t values ($1)",
      ["secret"],
      Object.assign(new Error("secret"), { severity: "ERROR" }, fields)
    )
  );
const refuse = (code: ExampleError["code"]) =>
  Effect.fail(new ExampleError({ code, message: `Refused: ${code}` }));

const bug = new TypeError("undefined is not a set");
const outcomes = {
  transaction: Effect.flatMap(Db, (db) => db.transaction(Effect.succeed(1))),
  callbackBug: Effect.flatMap(Db, (db) => db.run(() => Promise.reject(bug))),
  success: Effect.succeed({ saved: true }),
  service: Effect.flatMap(Db, (db) => db.run(async (q) => q === fakeDb)),
  bad: refuse("BAD"),
  forbidden: refuse("FORBIDDEN"),
  missing: refuse("MISSING"),
  taken: refuse("TAKEN"),
  early: refuse("EARLY"),
  constraint: Effect.fail(databaseError({ code: "23505", constraint: "uq_secret" })),
  database: Effect.fail(databaseError({ code: "55P03" })),
  defect: Effect.die(new Error("secret bug")),
  interruption: Effect.interrupt,
  refusalAndDefect: Effect.failCause(
    Cause.combine(
      Cause.fail(new ExampleError({ code: "TAKEN", message: "Refused" })),
      Cause.die(new Error("secret bug"))
    )
  ),
};

const fakeDb = {} as Database;
const router = createTRPCRouter(
  Object.fromEntries(
    Object.entries<Effect.Effect<unknown, ExampleError | DatabaseError, Db>>(
      outcomes
    ).map(([name, effect]) => [
      name,
      publicProcedure.query(({ ctx }) => runProcedure(ctx.runtime, effect)),
    ])
  )
);

const call = async (name: keyof typeof outcomes, db = fakeDb) => {
  const onError = vi.fn(logServerError);
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const response = await fetchRequestHandler({
    endpoint: "/api/trpc",
    router,
    req: new Request(`http://localhost/api/trpc/${name}`),
    createContext: () => createTestContext({ db }),
    onError,
  });
  const body = await response.json();
  return {
    status: response.status,
    body,
    cause: onError.mock.calls[0]?.[0].error.cause as { _tag?: string } | undefined,
    logged: log.mock.calls,
  };
};
afterEach(() => {
  vi.restoreAllMocks();
});

it("answers with the value of a success", async () => {
  expect(await call("success")).toMatchObject({
    status: 200,
    body: { result: { data: { saved: true } } },
  });
});

it("runs on the database of the request", async () => {
  expect((await call("service")).body).toEqual({ result: { data: true } });
});

it.each([
  ["bad", 400, "BAD_REQUEST", "BAD"],
  ["forbidden", 403, "FORBIDDEN", "FORBIDDEN"],
  ["missing", 404, "NOT_FOUND", "MISSING"],
  ["taken", 409, "CONFLICT", "TAKEN"],
  ["early", 412, "PRECONDITION_FAILED", "EARLY"],
] as const)("tells the browser about a refusal: %s", async (name, status, code, domainErrorCode) => {
  const { body, ...answer } = await call(name);
  expect(answer.status).toBe(status);
  expect(body.error).toMatchObject({
    message: `Refused: ${domainErrorCode}`,
    data: { code, httpStatus: status, domainErrorCode },
  });
});

it.each([
  ["constraint", "ConstraintViolation"],
  ["database", "DatabaseFailure"],
  ["defect", undefined],
  ["interruption", undefined],
  ["refusalAndDefect", undefined],
] as const)("hides an unexpected failure and keeps it for the log: %s", async (name, tag) => {
  const { status, body, cause } = await call(name);
  expect(status).toBe(500);
  expect(body.error).toMatchObject({
    message: "Something went wrong. Please try again.",
    data: { code: "INTERNAL_SERVER_ERROR", domainErrorCode: null },
  });
  expect(JSON.stringify(body)).not.toContain("secret");
  expect(cause).toBeInstanceOf(Error);
  expect(cause?._tag).toBe(tag);
});

it("logs why a transaction could not connect", async () => {
  // Nothing listens on port 1.
  const pool = new Pool({ host: "127.0.0.1", port: 1, user: "nobody" });
  const { status, logged } = await call("transaction", drizzle(pool, { schema }));
  expect(status).toBe(500);
  expect(logged).toEqual([
    [
      "tRPC failed",
      {
        path: "transaction",
        errors: [
          expect.objectContaining({ name: "DatabaseFailure" }),
          {
            name: "Error",
            code: "ECONNREFUSED",
            message: "connect ECONNREFUSED 127.0.0.1:1",
            stack: expect.any(String),
          },
        ],
      },
    ],
  ]);
});

it("logs no value of a failed query", async () => {
  const { logged } = await call("database");
  expect(logged[0][1]).toMatchObject({ sqlState: "55P03" });
  expect(inspect(logged, { depth: 10 })).not.toContain("secret");
});

it("logs a bug in a callback", async () => {
  const { status, logged } = await call("callbackBug");
  expect(status).toBe(500);
  expect(logged).toEqual([
    [
      "tRPC failed",
      {
        path: "callbackBug",
        errors: [
          expect.objectContaining({ name: "DatabaseFailure" }),
          { name: "TypeError", code: null, message: bug.message, stack: bug.stack },
        ],
      },
    ],
  ]);
});

it("does not accept an effect with a loose end", () => {
  const { runtime } = createTestContext({ db: fakeDb });
  const unknownError = Effect.fail(new Error("not a refusal"));
  const outsideTransaction = Effect.flatMap(Tx, (tx) => tx.run(async () => 1));
  const refusedByTheCompiler = [
    // @ts-expect-error A failure needs a status, so it must be a DomainError.
    () => runProcedure(runtime, unknownError),
    // @ts-expect-error `Tx` exists only inside a transaction.
    () => runProcedure(runtime, outsideTransaction),
  ];
  expect(refusedByTheCompiler).toHaveLength(2);
});
