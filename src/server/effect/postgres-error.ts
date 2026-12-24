// Does not import `effect`: code that is not converted yet uses it too.

export interface PostgresError {
  readonly sqlState: string;
  readonly constraint: string | null;
}

const MAX_CAUSES = 5;

/** The error and the errors it wraps, outermost first. */
export function errorChain(error: unknown): Error[] {
  const chain: Error[] = [];
  let current = error;
  while (current instanceof Error && chain.length < MAX_CAUSES) {
    chain.push(current);
    current = current.cause;
  }
  return chain;
}

/**
 * What Postgres answered, or null if the error did not come from Postgres.
 * Drizzle wraps the driver's error, so its fields are only on a `cause`.
 */
export function readPostgresError(error: unknown): PostgresError | null {
  for (const { code, severity, constraint } of errorChain(error) as Array<
    Error & { code?: unknown; severity?: unknown; constraint?: unknown }
  >) {
    // Node's own errors, such as ECONNREFUSED, have a code but no severity.
    if (typeof code === "string" && typeof severity === "string") {
      return {
        sqlState: code,
        constraint: typeof constraint === "string" ? constraint : null,
      };
    }
  }
  return null;
}
