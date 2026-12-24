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

it("logs what any other error says", () => {
  const cause = new Error("QSTASH_TOKEN is required for background alerts");
  expect(logged(unexpected(cause))).toEqual([
    [
      "tRPC failed",
      { path: "some.procedure", name: "Error", message: cause.message, stack: cause.stack },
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
      },
    ],
  ]);
});

it("does not log a refusal", () => {
  expect(logged(new TRPCError({ code: "CONFLICT" }))).toEqual([]);
});
