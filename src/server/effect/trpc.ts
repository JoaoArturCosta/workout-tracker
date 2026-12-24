import { TRPCError } from "@trpc/server";
import { Cause, Effect, Exit, Result } from "effect";

import type { DatabaseError, DomainError } from "./errors";
import type { AppRuntime, AppServices } from "./runtime";

/**
 * Run a procedure's Effect. A refusal keeps its message, code and status.
 * Everything else becomes a 500, which the offline queue tries again.
 *
 * tRPC's abort signal is not passed on: the queue gives up on a slow answer
 * after 15 seconds, and the server must still finish the work.
 */
export async function runProcedure<A, E extends DomainError | DatabaseError>(
  runtime: AppRuntime,
  effect: Effect.Effect<A, E, AppServices>
): Promise<A> {
  const exit = await runtime.runPromiseExit(effect);
  if (Exit.isSuccess(exit)) return exit.value;
  throw toTRPCError(exit.cause);
}

function toTRPCError(cause: Cause.Cause<DomainError | DatabaseError>): TRPCError {
  // A bug counts more than a refusal that came with it.
  const defect = Cause.findDefect(cause);
  if (Result.isSuccess(defect)) return unexpected(defect.success);

  const failure = Cause.findError(cause);
  if (Result.isFailure(failure)) return unexpected(Cause.squash(cause));

  const error = failure.success;
  // By tag: after a reload in development, `instanceof` meets the old class.
  if (isDatabaseError(error)) return unexpected(error);
  return new TRPCError({ code: error.status, message: error.message, cause: error });
}

const isDatabaseError = (error: DomainError | DatabaseError): error is DatabaseError =>
  error._tag === "ConstraintViolation" || error._tag === "DatabaseFailure";

const unexpected = (cause: unknown) =>
  new TRPCError({ code: "INTERNAL_SERVER_ERROR", cause });
