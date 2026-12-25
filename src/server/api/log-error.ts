import type { TRPCError } from "@trpc/server";
import { DrizzleQueryError } from "drizzle-orm/errors";

import { errorChain, readPostgresError } from "@/server/effect/postgres-error";

/**
 * What the driver says when Postgres gave no answer. These are its own fixed
 * sentences, so they hold no values. Any other text of a failed query might.
 */
const DRIVER_MESSAGES = new Set([
  "timeout exceeded when trying to connect",
  "timeout expired",
  "Query read timeout",
  "Connection terminated",
  "Connection terminated unexpectedly",
  "Connection terminated due to connection timeout",
  "Client has encountered a connection error and is not queryable",
  "Client was closed and is not queryable",
  "Cannot use a pool after calling end on the pool",
]);

const readCode = (error: Error & { code?: unknown }) =>
  typeof error.code === "string" ? error.code : null;

/**
 * The parts of an error that may be logged. Log this and never the error
 * itself: console.error prints every property and cause.
 *
 * What a database error says holds the values of the query, which are health
 * data, so its message, stack and parameters are left out. Drizzle's `query`
 * holds placeholders only.
 */
export function describeForLog(error: unknown) {
  const chain = errorChain(error);
  const postgres = readPostgresError(error);
  const failedQuery = chain.find((link) => link instanceof DrizzleQueryError);
  if (!postgres && !failedQuery) {
    return {
      errors: chain.map((link) => ({
        name: link.name,
        code: readCode(link),
        message: link.message,
        stack: link.stack,
      })),
    };
  }
  const origin = chain[chain.length - 1];
  return {
    name: origin.name,
    sqlState: postgres?.sqlState ?? null,
    constraint: postgres?.constraint ?? null,
    query: failedQuery?.query ?? null,
    // Without an answer from Postgres, Node's code or the driver says why.
    ...(!postgres && {
      code: readCode(origin),
      message: chain.find(({ message }) => DRIVER_MESSAGES.has(message))?.message ?? null,
    }),
  };
}

/** Log a failure we did not expect. The browser gets only a generic message. */
export function logServerError({ path, error }: { path?: string; error: TRPCError }) {
  if (error.code !== "INTERNAL_SERVER_ERROR") return;
  console.error("tRPC failed", {
    path: path ?? null,
    ...describeForLog(error.cause ?? error),
  });
}
