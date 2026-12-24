import { TRPCError } from "@trpc/server";
import { DrizzleQueryError } from "drizzle-orm/errors";
import { afterEach, expect, it, vi } from "vitest";

import { logServerError } from "./log-error";

afterEach(() => {
  vi.restoreAllMocks();
});

const logged = (error: TRPCError) => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  logServerError({ path: "some.procedure", error });
  return log.mock.calls;
};
const unexpected = (cause?: Error) =>
  new TRPCError({ code: "INTERNAL_SERVER_ERROR", cause, message: cause?.message });

it("logs what any other error says, and every error it wraps", () => {
  const refused = Object.assign(new Error("connect"), { code: "ECONNREFUSED" });
  const cause = new TypeError("no publisher", { cause: refused });
  expect(logged(unexpected(cause))).toEqual([
    [
      "tRPC failed",
      {
        path: "some.procedure",
        errors: [
          { name: "TypeError", code: null, message: "no publisher", stack: cause.stack },
          { name: "Error", code: "ECONNREFUSED", message: "connect", stack: refused.stack },
        ],
      },
    ],
  ]);
});

it("says why the database gave no answer, without the values", () => {
  const refused = Object.assign(new Error("connect"), { code: "ECONNREFUSED" });
  const cause = new DrizzleQueryError("select $1", ["secret"], refused);
  expect(logged(unexpected(cause))).toEqual([
    [
      "tRPC failed",
      {
        path: "some.procedure",
        name: "Error",
        sqlState: null,
        constraint: null,
        query: "select $1",
        code: "ECONNREFUSED",
        message: null,
      },
    ],
  ]);
});

it.each([
  "timeout exceeded when trying to connect",
  "Connection terminated due to connection timeout",
  "Connection terminated unexpectedly",
  "Client has encountered a connection error and is not queryable",
])("repeats a fixed text of the driver: %s", (message) => {
  const cause = new DrizzleQueryError("select $1", ["secret"], new Error(message));
  expect(logged(unexpected(cause))[0][1]).toMatchObject({ code: null, message });
});

it("repeats no other text of a failed query", () => {
  const texts = ["bad value: secret", "Connection terminated unexpectedly: secret"];
  for (const text of texts) {
    const cause = new DrizzleQueryError("select $1", ["secret"], new Error(text));
    expect(logged(unexpected(cause)).at(-1)?.[1]).toMatchObject({ message: null });
  }
  const answered = Object.assign(new Error("Connection terminated unexpectedly"), {
    severity: "ERROR",
    code: "22P02",
  });
  expect(logged(unexpected(answered)).at(-1)?.[1]).toEqual({
    path: "some.procedure",
    name: "Error",
    sqlState: "22P02",
    constraint: null,
    query: null,
  });
});

it("does not log a refusal", () => {
  expect(logged(new TRPCError({ code: "CONFLICT" }))).toEqual([]);
});
