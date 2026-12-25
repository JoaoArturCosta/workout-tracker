import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import type { Client } from "pg";

import { readTarget, Refusal, reportError } from "./read-target";

// Removes a coach who has or had clients, which the app refuses. Everything about the
// coach as a person goes. The account stays without a name and an address, because the
// rows of the clients hang on it. It is marked as removed, which signs the coach out on
// every device. Run it once without --apply, check what it shows, then
// run it again as it says. The steps around it are in docs/runbooks/account-deletion.md.

const USAGE = `Usage: REMOVE_COACH_DATABASE_URL=... tsx scripts/remove-coach.ts
  --email <email of the coach>
  [--confirm <user>@<host>:<port>/<database>] [--user-id <account id> [--apply]]
It needs --confirm to write, and to read a database that is not on this machine.`;

const readArguments = (argv: string[]) => {
  try {
    const { values } = parseArgs({
      args: argv,
      options: {
        email: { type: "string" },
        confirm: { type: "string" },
        apply: { type: "boolean", default: false },
        "user-id": { type: "string" },
      },
    });
    const email = values.email?.trim();
    return email ? { ...values, email } : null;
  } catch {
    return null;
  }
};

const isLocal = (host: string) =>
  ["localhost", "127.0.0.1", "::1", "[::1]"].includes(host);

/** The same locks in the same order as src/server/account/delete.ts. */
const LOCKS = [
  "select from public.coach_profiles where user_id = $1 for update",
  "select from public.coaching_relationships where client_id = $1 or coach_id = $1 order by id for update",
  "select from public.workout_templates where user_id = $1 order by id for update",
  "select from public.exercises where user_id = $1 order by id for update",
  "select from public.workout_sessions where user_id = $1 order by id for update",
  `select from public.rest_periods r where r.session_id in
     (select id from public.workout_sessions where user_id = $1) order by r.id for update`,
  "select from public.users where id = $1 for update",
];

/** Their own rows, by the column that names them. What hangs on a row goes with it. */
const OWN = [
  { what: "Workouts", table: "workout_sessions", column: "user_id" },
  // Before the coaching, because a template names the one it was written in.
  { what: "Templates", table: "workout_templates", column: "user_id" },
  { what: "Check-in days", table: "daily_checkins", column: "user_id" },
  { what: "Coaching as someone's client", table: "coaching_relationships", column: "client_id" },
  { what: "Devices", table: "workout_devices", column: "user_id" },
  { what: "Sign-ins", table: "accounts", column: "user_id" },
  { what: "Sessions", table: "sessions", column: "user_id" },
];

const UNUSED = `not exists (select from public.template_exercises t
    join public.workout_templates w on w.id = t.template_id
    where t.exercise_id = e.id and w.user_id <> $1)
  and not exists (select from public.session_exercises s
    join public.workout_sessions w on w.id = s.session_id
    where s.exercise_id = e.id and w.user_id <> $1)`;

const count = async (client: Client, from: string, id: string) => {
  const { rows } = await client.query<{ n: number }>(
    `select count(*)::int as n from ${from}`,
    [id]
  );
  return rows[0].n;
};

const remove = async (client: Client, id: string) => {
  // First, while their templates and workouts still say who else uses one.
  await client.query(
    `update public.exercises e set user_id = null, is_custom = true
      where user_id = $1 and not (${UNUSED})`,
    [id]
  );
  await client.query(
    `delete from public.verification_tokens where identifier =
      (select email from public.users where id = $1)`,
    [id]
  );
  for (const { table, column } of OWN) {
    await client.query(`delete from public.${table} where ${column} = $1`, [id]);
  }
  await client.query("delete from public.exercises where user_id = $1", [id]);
  await client.query(
    "update public.coach_profiles set display_name = 'Removed' where user_id = $1",
    [id]
  );
  await client.query(
    `update public.users set name = null, email = null, email_verified = null, image = null,
      locale = null, time_zone = null, removed_at = now() where id = $1`,
    [id]
  );
};

/**
 * Returns the exit code. It never reads DATABASE_URL or `.env.local`, which may
 * name the live database.
 */
export async function removeCoach(
  argv: string[],
  address: string | undefined,
  print: (line: string) => void
): Promise<number> {
  const options = readArguments(argv);
  if (!options) {
    print(USAGE);
    return 1;
  }
  const { email, apply, "user-id": userId } = options;
  try {
    const client = readTarget("REMOVE_COACH_DATABASE_URL", address, print);
    const target = `${client.user}@${client.host}:${client.port}/${client.database}`;
    if (apply && !userId) {
      throw new Refusal("--apply needs --user-id. Run without --apply to see it.");
    }
    // As in make-coach.ts: a local port can be a tunnel, so a write needs it there too.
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
      await client.query("set local lock_timeout = '5s'; set local statement_timeout = '60s'");
      // Their address is gone, so only the id can still find them.
      const { rowCount: already } = await client.query(
        "select from public.users where id::text = $1 and removed_at is not null",
        [userId ?? null]
      );
      if (already) {
        print(`Nothing written. This coach is already removed: ${userId}`);
        return 0;
      }
      const { rows } = await client.query<{ id: string; coach: boolean }>(
        `select u.id, c.user_id is not null as coach
          from public.users u left join public.coach_profiles c on c.user_id = u.id
          where lower(u.email) = lower($1)`,
        [email]
      );
      if (rows.length !== 1) {
        const hint = " If you removed this coach before, add --user-id <id> to see it.";
        throw new Refusal(
          `${rows.length} accounts have this email.${rows.length ? "" : hint}`
        );
      }
      const [{ id, coach }] = rows;
      print(`Account: ${id}`);
      if (userId && userId !== id) {
        throw new Refusal("--user-id is not the account with this email.");
      }
      if (apply) for (const lock of LOCKS) await client.query(lock, [id]);

      const clients = "public.coaching_relationships where coach_id = $1 and client_id is not null";
      const kept = await count(client, clients, id);
      if (!coach || kept === 0) {
        throw new Refusal(
          "this account never had a client. Its owner can delete it in the app."
        );
      }
      const open = await count(
        client,
        "public.coaching_relationships where coach_id = $1 and status <> 'Ended'",
        id
      );
      if (open > 0) {
        throw new Refusal(
          `${open} of their clients and invites are still open. End each one in the app first, so that the client gets their programme back and no link works.`
        );
      }

      print("Goes:");
      for (const { what, table, column } of OWN) {
        print(`  ${what}: ${await count(client, `public.${table} where ${column} = $1`, id)}`);
      }
      const unused = await count(
        client,
        `public.exercises e where user_id = $1 and ${UNUSED}`,
        id
      );
      const all = await count(client, "public.exercises where user_id = $1", id);
      print(`  Exercises that nobody else uses: ${unused}`);
      print("  The name, the email address, the picture and the settings");
      print("Stays:");
      print(`  Clients, with their check-ins, reviews and records of consent: ${kept}`);
      print(`  Exercises that others use, without an owner: ${all - unused}`);
      print("  The empty account, which the rows of the clients name");

      if (apply) {
        await remove(client, id);
        await client.query("commit");
        print(
          `Coach removed: ${id}. Keep this id: after a restored backup they have to go again.`
        );
      } else {
        print(
          `Nothing written. To remove this coach, add --apply --user-id ${id} --confirm ${target}`
        );
      }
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
  process.exitCode = await removeCoach(
    process.argv.slice(2),
    process.env.REMOVE_COACH_DATABASE_URL,
    console.log
  );
}
