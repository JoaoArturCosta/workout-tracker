import { DrizzleQueryError } from "drizzle-orm/errors";
import { describe, expect, it } from "vitest";

import { DomainError, toDatabaseError } from "./errors";
import { readPostgresError } from "./postgres-error";

const fromDrizzle = (fields: object) =>
  new DrizzleQueryError(
    "insert into t values ($1)",
    ["secret"],
    Object.assign(new Error("secret already exists"), fields)
  );

describe("toDatabaseError", () => {
  it("names the constraint of a unique violation that Drizzle wrapped", () => {
    const cause = fromDrizzle({
      severity: "ERROR",
      code: "23505",
      constraint: "uq_example",
    });
    const error = toDatabaseError(cause);
    expect(error).toMatchObject({
      _tag: "ConstraintViolation",
      constraint: "uq_example",
    });
    // The log still finds the driver's error through the typed one.
    expect(readPostgresError(error)?.sqlState).toBe("23505");
    expect(error.message).not.toContain("secret");
  });

  it("keeps the state of any other answer from Postgres", () => {
    const cause = fromDrizzle({ severity: "ERROR", code: "55P03" });
    expect(toDatabaseError(cause)).toMatchObject({
      _tag: "DatabaseFailure",
      sqlState: "55P03",
      cause,
    });
  });

  it("has no state for a lost connection", () => {
    const cause = fromDrizzle({ code: "ECONNREFUSED" });
    expect(toDatabaseError(cause)).toMatchObject({
      _tag: "DatabaseFailure",
      sqlState: null,
    });
  });
});

describe("DomainError", () => {
  class ExampleError extends DomainError("ExampleError", {
    MISSING: "NOT_FOUND",
    TAKEN: "CONFLICT",
  }) {}

  it("answers with the status of its code", () => {
    const error = new ExampleError({ code: "TAKEN", message: "Already taken" });
    expect(error).toMatchObject({
      _tag: "ExampleError",
      code: "TAKEN",
      status: "CONFLICT",
      message: "Already taken",
    });
    expect(error).toBeInstanceOf(Error);
    // @ts-expect-error Only the listed codes exist.
    expect(new ExampleError({ code: "OTHER", message: "" }).status).toBeUndefined();
  });

  it("does not allow a status that the offline queue misreads", () => {
    // @ts-expect-error sync.ts takes 401 for "signed out" and tries again.
    DomainError("Refused", { NO: "UNAUTHORIZED" });
  });
});
