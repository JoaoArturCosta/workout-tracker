import { describe, expect, it } from "vitest";

import { readPostgresError } from "./postgres-error";

const postgresError = (fields: { code: string; constraint?: string }) =>
  Object.assign(new Error("duplicate key"), { severity: "ERROR", ...fields });

describe("readPostgresError", () => {
  it("finds the driver error inside the errors that wrap it", () => {
    const driver = postgresError({ code: "23505", constraint: "uq_example" });
    const wrapped = new Error("outer", {
      cause: new Error("Failed query", { cause: driver }),
    });
    const expected = { sqlState: "23505", constraint: "uq_example" };
    expect(readPostgresError(driver)).toEqual(expected);
    expect(readPostgresError(wrapped)).toEqual(expected);
  });

  it("has no constraint for an error that names none", () => {
    expect(readPostgresError(postgresError({ code: "57014" }))).toEqual({
      sqlState: "57014",
      constraint: null,
    });
  });

  it("does not take a lost connection for an answer from Postgres", () => {
    const refused = Object.assign(new Error("connect"), { code: "ECONNREFUSED" });
    expect(readPostgresError(new Error("Failed", { cause: refused }))).toBeNull();
  });

  it("stops on an error that is its own cause", () => {
    const loop = new Error("loop");
    loop.cause = loop;
    expect(readPostgresError(loop)).toBeNull();
    expect(readPostgresError(undefined)).toBeNull();
  });
});
