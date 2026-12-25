import { Client } from "pg";

// For scripts that may run against the live database. They take its address from
// a variable of their own, never from DATABASE_URL or `.env.local`, and show where
// they go before they connect.

export class Refusal extends Error {}

/** `pg` lets a parameter such as ?host= replace the host in the address. */
const checkAddress = (variable: string, address: string) => {
  const url = URL.canParse(address) ? new URL(address) : null;
  if (!url || !["postgres:", "postgresql:"].includes(url.protocol)) {
    throw new Refusal(`${variable} is not a Postgres address.`);
  }
  if ([...url.searchParams.keys()].some((key) => key !== "sslmode")) {
    throw new Refusal("the address may have no parameter other than sslmode.");
  }
};

/** Prints the target. The caller connects, after any check of its own. */
export function readTarget(
  variable: string,
  address: string | undefined,
  print: (line: string) => void
) {
  if (!address) throw new Refusal(`set ${variable}.`);
  checkAddress(variable, address);
  // `pg` sends it along, and a search_path in it changes which tables are meant.
  if (process.env.PGOPTIONS !== undefined) {
    throw new Refusal("unset PGOPTIONS. It can point at other tables.");
  }
  const client = new Client({
    connectionString: address,
    connectionTimeoutMillis: 10_000,
  });
  // What `pg` will really use, also when a PGHOST or PGUSER fills a gap.
  print(`Host: ${client.host}`);
  print(`Port: ${client.port}`);
  print(`User: ${client.user}`);
  print(`Database: ${client.database}`);
  return client;
}

/** The exit code for an error, which it prints. */
export function reportError(error: unknown, print: (line: string) => void): 1 {
  if (error instanceof Refusal) print(`Refused: ${error.message}`);
  else print(`Failed: ${error instanceof Error ? error.message : String(error)}`);
  return 1;
}
