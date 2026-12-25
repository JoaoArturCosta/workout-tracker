import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client } from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { checkMigrations, readOnly } from "../../scripts/check-migrations";
import { scratchDatabase } from "./scratch-database";

const database = `check_migrations_${process.pid}`;
const scratch = scratchDatabase(database);
const VARIABLE = "CHECK_MIGRATIONS_DATABASE_URL";

/** `[when, tag]`, in the order of the journal. */
type Entries = [when: number, tag: string][];
const first: Entries = [
  [1000, "0000_a"],
  [2000, "0001_b"],
];

describe.skipIf(!process.env.TEST_DATABASE_URL)("check-migrations", () => {
  let folder: string;
  let address: string;

  beforeEach(async () => {
    folder = mkdtempSync(path.join(tmpdir(), "check-migrations-"));
    address = await scratch.create();
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    rmSync(folder, { recursive: true });
    await scratch.drop();
  });

  const write = (entries: Entries, sql = (tag: string) => `create table "${tag}" ()`) => {
    mkdirSync(path.join(folder, "meta"), { recursive: true });
    for (const [, tag] of entries) writeFileSync(path.join(folder, `${tag}.sql`), sql(tag));
    writeFileSync(
      path.join(folder, "meta/_journal.json"),
      JSON.stringify({
        entries: entries.map(([when, tag], idx) => ({ idx, when, tag, breakpoints: true })),
      })
    );
  };
  const withClient = async <T>(work: (client: Client) => Promise<T>) => {
    const client = new Client({ connectionString: address });
    await client.connect();
    return work(client).finally(() => client.end());
  };
  const apply = () =>
    withClient((client) => migrate(drizzle(client), { migrationsFolder: folder }));
  const run = async (...argv: string[]) => {
    const lines: string[] = [];
    const code = await checkMigrations(argv, address, (line) => lines.push(line), folder);
    return { code, text: lines.join("\n") };
  };

  it("passes before and after a migration that Drizzle will apply", async () => {
    write(first);
    await apply();
    write([...first, [3000, "0002_c"]]);

    const before = await run("--before");
    expect(before.code).toBe(0);
    expect(before.text).toContain(`Database: ${database}`);
    expect(before.text).toContain("OK: 2 applied, 1 to apply: 0002_c");
    expect(await run("--after")).toMatchObject({
      code: 1,
      text: expect.stringContaining("Not applied: 0002_c"),
    });

    await apply();
    expect(await run("--after")).toMatchObject({
      code: 0,
      text: expect.stringContaining("OK: all 3 are applied"),
    });
  });

  it("with --only, passes only when that one is all there is to apply", async () => {
    const drop: Entries[number] = [4000, "0003_drop"];
    const only = () => run("--before", "--only", "0003_drop");
    write(first);
    await apply();

    // The one that must come first, before the deploy, is still to apply.
    write([...first, [3000, "0002_c"], drop]);
    expect(await run("--before")).toMatchObject({ code: 0 });
    expect(await only()).toMatchObject({
      code: 1,
      text: expect.stringContaining("Expected only 0003_drop to apply. To apply: 0002_c, 0003_drop"),
    });

    write([...first, [3000, "0002_c"]]);
    await apply();
    expect(await only()).toMatchObject({
      code: 1,
      text: expect.stringContaining("Expected only 0003_drop to apply. To apply: none"),
    });
    write([...first, [3000, "0002_c"], drop]);
    expect(await only()).toMatchObject({
      code: 0,
      text: expect.stringContaining("OK: 3 applied, 1 to apply: 0003_drop"),
    });
    expect(await run("--before", "--only", "0002_c")).toMatchObject({ code: 1 });

    await apply();
    expect(await only()).toMatchObject({ code: 1 });
  });

  it("finds the migration that Drizzle would skip without a word", async () => {
    write(first);
    await apply();
    write([...first, [1500, "0002_late"]]);

    expect(await run("--before")).toMatchObject({
      code: 1,
      text: expect.stringContaining("Drizzle would skip 0002_late"),
    });
    // What happens to someone who does not run the check.
    await apply();
    const tables = await withClient((client) =>
      client.query("select tablename from pg_tables where schemaname = 'public' order by 1")
    );
    expect(tables.rows).toEqual([{ tablename: "0000_a" }, { tablename: "0001_b" }]);
    expect(await run("--after")).toMatchObject({
      code: 1,
      text: expect.stringContaining("Not applied: 0002_late"),
    });
  });

  it("finds a pending migration that another pending one overtakes", async () => {
    write(first);
    await apply();
    write([...first, [4000, "0002_c"], [3000, "0003_d"]]);
    const { code, text } = await run("--before");
    // Drizzle compares only with the last one applied, so both would run now. The
    // second is skipped as soon as they are applied one at a time.
    expect(code).toBe(1);
    expect(text).toContain("Drizzle would skip 0003_d");
  });

  it("finds a file that changed after it was applied", async () => {
    write(first);
    await apply();
    write([...first, [3000, "0002_c"]], (tag) => `create table "${tag}_changed" ()`);
    for (const flag of ["--before", "--after"]) {
      const { code, text } = await run(flag);
      expect(code).toBe(1);
      expect(text).toContain("Number 1 in the database is not 0000_a");
    }
  });

  it("finds a migration in the database that this code does not have", async () => {
    write([...first, [3000, "0002_c"]]);
    await apply();
    write(first);
    for (const flag of ["--before", "--after"]) {
      const { code, text } = await run(flag);
      expect(code).toBe(1);
      expect(text).toContain("Number 3 in the database is not in this code");
    }
  });

  it("refuses a database that Drizzle never migrated", async () => {
    write(first);
    for (const flag of ["--before", "--after"]) {
      const { code, text } = await run(flag);
      expect(code).toBe(1);
      expect(text).toContain("Refused: this database has no drizzle.__drizzle_migrations.");
    }
  });

  it("cannot write", async () => {
    write(first);
    await apply();
    await withClient(async (client) => {
      const written = readOnly(client, () =>
        client.query("insert into drizzle.__drizzle_migrations (hash, created_at) values ('x', 1)")
      );
      await expect(written).rejects.toThrow("read-only transaction");
      const opened = readOnly(client, async () => {
        await client.query("select 1");
        await client.query("set transaction read write");
      });
      await expect(opened).rejects.toThrow("must be set before any query");
    });
  });

  it("agrees with this repository's own migrations", async () => {
    const lines: string[] = [];
    const code = await checkMigrations(["--after"], process.env.TEST_DATABASE_URL, (line) => lines.push(line));
    expect(lines.join("\n")).toContain("OK: all");
    expect(code).toBe(0);
  });

  it.each([
    [[]],
    [["--before", "--after"]],
    [["--befor"]],
    [["--before", "extra"]],
    [["--before", "--only"]],
    [["--only", "0000_a"]],
    [["--after", "--only", "0000_a"]],
  ])("refuses the arguments %j", async (argv) => {
    const { code, text } = await run(...argv);
    expect(code).toBe(1);
    expect(text).toContain("Usage:");
  });
});

it("needs its own variable and never falls back", async () => {
  vi.stubEnv("DATABASE_URL", "postgresql://live.invalid/live");
  const lines: string[] = [];
  expect(await checkMigrations(["--before"], undefined, (line) => lines.push(line))).toBe(1);
  expect(lines).toEqual([`Refused: set ${VARIABLE}.`]);
  vi.unstubAllEnvs();
});
