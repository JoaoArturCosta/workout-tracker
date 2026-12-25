import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import { readMigrationFiles } from "drizzle-orm/migrator";
import type { Client } from "pg";

import { readTarget, Refusal, reportError } from "./read-target";

// Drizzle skips a migration that is older than the last one applied, and still
// prints success. Run this before and after `npm run db:migrate`. It only reads.

const USAGE = `Usage: CHECK_MIGRATIONS_DATABASE_URL=... tsx scripts/check-migrations.ts --before [--only <tag>] | --after
  --before  the database holds the first migrations of this code, and Drizzle
            will apply all the others
  --only    with --before: that is this one migration, and nothing else
  --after   the database holds exactly the migrations of this code`;

const readArguments = (argv: string[]) => {
  try {
    const { before, after, only } = parseArgs({
      args: argv,
      options: {
        before: { type: "boolean" },
        after: { type: "boolean" },
        only: { type: "string" },
      },
    }).values;
    if (before === after || (after && only !== undefined)) return null;
    return { moment: before ? "before" : "after", only };
  } catch {
    return null;
  }
};

/** Runs the work in a transaction in which Postgres refuses every write. */
export async function readOnly<T>(client: Client, work: () => Promise<T>): Promise<T> {
  await client.query("begin read only");
  try {
    return await work();
  } finally {
    await client.query("rollback");
  }
}

const readApplied = async (client: Client) => {
  const { rows: tables } = await client.query<{ found: boolean }>(
    "select to_regclass('drizzle.__drizzle_migrations') is not null as found"
  );
  if (!tables[0].found) {
    throw new Refusal("this database has no drizzle.__drizzle_migrations.");
  }
  const { rows } = await client.query<{ hash: string; created_at: string }>(
    "select hash, created_at from drizzle.__drizzle_migrations order by id"
  );
  return rows;
};

/** The migrations of this code, with the hash that Drizzle stores for each. */
const readJournal = (folder: string) => {
  const { entries } = JSON.parse(
    readFileSync(path.join(folder, "meta/_journal.json"), "utf8")
  ) as { entries: { tag: string }[] };
  return readMigrationFiles({ migrationsFolder: folder }).map(
    ({ hash, folderMillis }, index) => ({
      tag: entries[index].tag,
      hash,
      when: folderMillis,
    })
  );
};

/** Returns the exit code. */
export async function checkMigrations(
  argv: string[],
  address: string | undefined,
  print: (line: string) => void,
  folder = path.join(import.meta.dirname, "../drizzle")
): Promise<number> {
  const asked = readArguments(argv);
  if (!asked) {
    print(USAGE);
    return 1;
  }
  const { moment, only } = asked;
  try {
    const client = readTarget("CHECK_MIGRATIONS_DATABASE_URL", address, print);
    const journal = readJournal(folder);
    await client.connect();
    const applied = await readOnly(client, () => readApplied(client)).finally(() =>
      client.end()
    );

    const problems = applied.flatMap(({ hash }, index) => {
      const expected = journal.at(index);
      if (expected?.hash === hash) return [];
      const place = `Number ${index + 1} in the database is not`;
      return [expected ? `${place} ${expected.tag}` : `${place} in this code`];
    });
    const pending = journal.slice(applied.length);
    const names = pending.map(({ tag }) => tag).join(", ") || "none";
    if (moment === "after") {
      problems.push(...pending.map(({ tag }) => `Not applied: ${tag}`));
    } else {
      let last = Math.max(0, ...applied.map(({ created_at }) => Number(created_at)));
      for (const { tag, when } of pending) {
        if (when <= last) {
          problems.push(`Drizzle would skip ${tag}: it is not newer than the one before it`);
        }
        last = Math.max(last, when);
      }
      if (only !== undefined && !(pending.length === 1 && pending[0].tag === only)) {
        problems.push(`Expected only ${only} to apply. To apply: ${names}`);
      }
    }
    problems.forEach(print);
    if (problems.length > 0) return 1;
    if (moment === "after") print(`OK: all ${journal.length} are applied.`);
    else print(`OK: ${applied.length} applied, ${pending.length} to apply: ${names}`);
    return 0;
  } catch (error) {
    return reportError(error, print);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await checkMigrations(
    process.argv.slice(2),
    process.env.CHECK_MIGRATIONS_DATABASE_URL,
    console.log
  );
}
