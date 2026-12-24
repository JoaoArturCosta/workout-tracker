import type { TRPCError } from "@trpc/server";
import { DrizzleQueryError } from "drizzle-orm/errors";

import { errorChain, readPostgresError } from "@/server/effect/postgres-error";

/**
 * The fields of an error that may be logged. What a database error says holds
 * the values of the query, which are health data, so its message, stack and
 * parameters are left out. Drizzle's `query` holds placeholders only.
 */
function describeForLog(error: Error) {
  const chain = errorChain(error);
  const postgres = readPostgresError(error);
  const failedQuery = chain.find((link) => link instanceof DrizzleQueryError);
  if (postgres || failedQuery) {
    const origin = chain[chain.length - 1] as Error & { code?: unknown };
    return {
      name: origin.name,
      sqlState: postgres?.sqlState ?? null,
      constraint: postgres?.constraint ?? null,
      query: failedQuery?.query ?? null,
      // Without an answer from Postgres, Node's code says why: ECONNREFUSED.
      ...(!postgres && typeof origin.code === "string" && { code: origin.code }),
    };
  }
  return { name: error.name, message: error.message, stack: error.stack };
}

/** Log a failure we did not expect. The browser gets only a generic message. */
export function logServerError({ path, error }: { path?: string; error: TRPCError }) {
  if (error.code !== "INTERNAL_SERVER_ERROR") return;
  // Never the error itself: console.error prints every property and cause.
  console.error("tRPC failed", {
    path: path ?? null,
    ...describeForLog(error.cause ?? error),
  });
}
