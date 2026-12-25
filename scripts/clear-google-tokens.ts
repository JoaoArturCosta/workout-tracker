import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import { readTarget, Refusal, reportError } from "./read-target";

// Clears the Google tokens that sign-ins stored before the app stopped keeping them.
// Run it once, after the deploy that stopped it, first without --apply. The steps are in
// docs/runbooks/account-deletion.md.

const USAGE = `Usage: CLEAR_TOKENS_DATABASE_URL=... tsx scripts/clear-google-tokens.ts
  [--confirm <user>@<host>:<port>/<database>] [--apply]
It needs --confirm to write, and to read a database that is not on this machine.`;

const HOLDS_A_TOKEN = "num_nonnulls(access_token, id_token, refresh_token) > 0";

const readArguments = (argv: string[]) => {
  try {
    return parseArgs({
      args: argv,
      options: {
        confirm: { type: "string" },
        apply: { type: "boolean", default: false },
      },
    }).values;
  } catch {
    return null;
  }
};

const isLocal = (host: string) =>
  ["localhost", "127.0.0.1", "::1", "[::1]"].includes(host);

/**
 * Returns the exit code. It never reads DATABASE_URL or `.env.local`, which may
 * name the live database.
 */
export async function clearGoogleTokens(
  argv: string[],
  address: string | undefined,
  print: (line: string) => void
): Promise<number> {
  const options = readArguments(argv);
  if (!options) {
    print(USAGE);
    return 1;
  }
  const { apply, confirm } = options;
  try {
    const client = readTarget("CLEAR_TOKENS_DATABASE_URL", address, print);
    const target = `${client.user}@${client.host}:${client.port}/${client.database}`;
    // As in make-coach.ts: a local port can be a tunnel, so a write needs it there too.
    if ((apply || !isLocal(client.host)) && confirm !== target) {
      const reason = isLocal(client.host)
        ? "--apply writes to this database"
        : "this is not a local database";
      throw new Refusal(`${reason}. If it is the right one, add --confirm ${target}`);
    }

    await client.connect();
    try {
      // Postgres itself refuses a write in a dry run.
      await client.query(apply ? "begin" : "begin read only");
      await client.query("set local lock_timeout = '5s'; set local statement_timeout = '60s'");
      const { rows } = await client.query<{ all: number; holding: number }>(
        `select count(*)::int as all, (count(*) filter (where ${HOLDS_A_TOKEN}))::int as holding
          from public.accounts`
      );
      print(`Sign-ins: ${rows[0].all}`);
      print(`With a stored token: ${rows[0].holding}`);
      if (!apply) {
        print(`Nothing written. To clear them, add --apply --confirm ${target}`);
        return 0;
      }
      const { rowCount } = await client.query(
        `update public.accounts set access_token = null, id_token = null, refresh_token = null
          where ${HOLDS_A_TOKEN}`
      );
      await client.query("commit");
      print(`Done. Cleared ${rowCount}.`);
      return 0;
    } finally {
      // Undoes what was not committed.
      await client.end();
    }
  } catch (error) {
    return reportError(error, print);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await clearGoogleTokens(
    process.argv.slice(2),
    process.env.CLEAR_TOKENS_DATABASE_URL,
    console.log
  );
}
