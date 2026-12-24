import type { TRPCError } from "@trpc/server";
import { Data } from "effect";

import { readPostgresError } from "./postgres-error";

/**
 * The answers a refusal may give. UNAUTHORIZED is missing on purpose: the
 * offline queue reads it as "signed out" and keeps trying.
 */
export type RefusalStatus = Extract<
  TRPCError["code"],
  | "BAD_REQUEST"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "PRECONDITION_FAILED"
  | "SERVICE_UNAVAILABLE"
>;

/** A refusal whose message is written for the user. */
export interface DomainError extends Error {
  readonly _tag: string;
  /** Reaches the browser as `domainErrorCode`. */
  readonly code: string;
  readonly status: RefusalStatus;
}

/**
 * The base class for a module's refusals:
 *
 *   class TemplateError extends DomainError("TemplateError", {
 *     TEMPLATE_NOT_FOUND: "NOT_FOUND",
 *   }) {}
 */
export const DomainError = <
  const Tag extends string,
  const Statuses extends Record<string, RefusalStatus>,
>(
  tag: Tag,
  statuses: Statuses
) =>
  class extends Data.TaggedError(tag)<{
    readonly code: keyof Statuses & string;
    readonly message: string;
  }> {
    get status(): RefusalStatus {
      return statuses[this.code];
    }
  };

/** Postgres refused a write because of a named constraint. */
export class ConstraintViolation extends Data.TaggedError("ConstraintViolation")<{
  readonly constraint: string;
  readonly cause: unknown;
}> {}

/** Any other database error. `sqlState` is null if Postgres did not answer. */
export class DatabaseFailure extends Data.TaggedError("DatabaseFailure")<{
  readonly sqlState: string | null;
  readonly cause: unknown;
}> {}

export type DatabaseError = ConstraintViolation | DatabaseFailure;

export function toDatabaseError(cause: unknown): DatabaseError {
  const postgres = readPostgresError(cause);
  // Class 23 is "integrity constraint violation".
  if (postgres?.constraint && postgres.sqlState.startsWith("23")) {
    return new ConstraintViolation({ constraint: postgres.constraint, cause });
  }
  return new DatabaseFailure({ sqlState: postgres?.sqlState ?? null, cause });
}
