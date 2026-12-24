import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import { Client } from "pg";

// Makes an account a coach. Nothing in the app can do it. Run it once without
// --apply, check the account it shows, then run it again as it says.

const USAGE = `Usage: MAKE_COACH_DATABASE_URL=... tsx scripts/make-coach.ts
  --email <email> --name <name that clients see, up to 80 characters>
  [--confirm <user>@<host>:<port>/<database>] [--apply --user-id <account id>]
It needs --confirm to write, and to read a database that is not on this machine.`;

class Refusal extends Error {}

const readArguments = (argv: string[]) => {
  try {
    const { values } = parseArgs({
      args: argv,
      options: {
        email: { type: "string" },
        name: { type: "string" },
        confirm: { type: "string" },
        apply: { type: "boolean", default: false },
        "user-id": { type: "string" },
      },
    });
    const email = values.email?.trim();
    const name = values.name?.trim();
    if (!email || !name || name.length > 80) return null;
    return { ...values, email, name };
  } catch {
    return null;
  }
};

/** `pg` lets a parameter such as ?host= replace the host in the address. */
const checkAddress = (address: string) => {
  const url = URL.canParse(address) ? new URL(address) : null;
  if (!url || !["postgres:", "postgresql:"].includes(url.protocol)) {
    throw new Refusal("MAKE_COACH_DATABASE_URL is not a Postgres address.");
  }
  if ([...url.searchParams.keys()].some((key) => key !== "sslmode")) {
    throw new Refusal("the address may have no parameter other than sslmode.");
  }
};

const isLocal = (host: string) =>
  ["localhost", "127.0.0.1", "::1", "[::1]"].includes(host);

/**
 * Returns the exit code. It never reads DATABASE_URL or `.env.local`, which may
 * name the live database.
 */
export async function makeCoach(
  argv: string[],
  address: string | undefined,
  print: (line: string) => void
): Promise<number> {
  const options = readArguments(argv);
  if (!options) {
    print(USAGE);
    return 1;
  }
  const { email, name, apply, "user-id": userId } = options;
  try {
    if (!address) throw new Refusal("set MAKE_COACH_DATABASE_URL.");
    checkAddress(address);
    // `pg` sends it along, and a search_path in it changes which tables are meant.
    if (process.env.PGOPTIONS !== undefined) {
      throw new Refusal("unset PGOPTIONS. It can point at other tables.");
    }
    const client = new Client({
      connectionString: address,
      connectionTimeoutMillis: 10_000,
    });
    // What `pg` will really use, also when a PGHOST or PGUSER fills a gap.
    const target = `${client.user}@${client.host}:${client.port}/${client.database}`;
    print(`Host: ${client.host}`);
    print(`Port: ${client.port}`);
    print(`User: ${client.user}`);
    print(`Database: ${client.database}`);
    if (apply && !userId) {
      throw new Refusal("--apply needs --user-id. Run without --apply to see it.");
    }
    // Some hosts serve many projects, and only the user tells them apart. A local
    // port can be a tunnel to another machine, so a write needs it there too.
    if ((apply || !isLocal(client.host)) && options.confirm !== target) {
      const reason = isLocal(client.host)
        ? "--apply writes to this database"
        : "this is not a local database";
      throw new Refusal(`${reason}. If it is the right one, add --confirm ${target}`);
    }

    await client.connect();
    try {
      // Postgres itself refuses a write in a dry run.
      await client.query(apply ? "begin" : "begin read only");
      const { rows } = await client.query<{
        id: string;
        created: string | null;
        workouts: string;
        coach_name: string | null;
      }>(
        `select u.id, u.created_at::date::text as created, c.display_name as coach_name,
           (select count(*) from public.workout_sessions s where s.user_id = u.id) as workouts
         from public.users u left join public.coach_profiles c on c.user_id = u.id
         where lower(u.email) = lower($1)`,
        [email]
      );
      if (rows.length !== 1) {
        throw new Refusal(`${rows.length} accounts have this email.`);
      }
      const [account] = rows;
      print(`Account: ${account.id}`);
      print(`Created: ${account.created ?? "unknown"}`);
      print(`Workouts: ${account.workouts}`);
      if (userId && userId !== account.id) {
        throw new Refusal("--user-id is not the account with this email.");
      }
      if (account.coach_name !== null && account.coach_name !== name) {
        throw new Refusal(
          `this account is already a coach named "${account.coach_name}".`
        );
      }
      if (account.coach_name !== null) {
        print("Nothing to do: this account is already that coach.");
      } else if (apply) {
        await client.query(
          "insert into public.coach_profiles (user_id, display_name) values ($1, $2)",
          [account.id, name]
        );
        await client.query("commit");
        print(`Done. This account is now a coach named "${name}".`);
      } else {
        print(
          `Nothing written. To make this account a coach named "${name}", add --apply --user-id ${account.id} --confirm ${target}`
        );
      }
      return 0;
    } finally {
      // Undoes what was not committed.
      await client.end();
    }
  } catch (error) {
    if (error instanceof Refusal) print(`Refused: ${error.message}`);
    else print(`Failed: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await makeCoach(
    process.argv.slice(2),
    process.env.MAKE_COACH_DATABASE_URL,
    console.log
  );
}
