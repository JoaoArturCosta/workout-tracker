import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { eq, inArray, sql } from "drizzle-orm";
import { Client } from "pg";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { coachProfiles, users, workoutSessions, workoutTemplates } from "@/lib/db/schema";
import { removeUsers } from "@/test/remove-users";
import { makeCoach } from "../../scripts/make-coach";
import { createTestDatabase } from "./db";

const id = (n: number) => `c5000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ana = id(1);
const twins = [id(2), id(3)];
const everyone = [ana, ...twins];
const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("make-coach", () => {
  const { db, pool } = url
    ? createTestDatabase()
    : ({} as ReturnType<typeof createTestDatabase>);

  const clean = async () => {
    await db.delete(coachProfiles).where(inArray(coachProfiles.userId, everyone));
    await removeUsers(db, everyone);
  };
  beforeEach(async () => {
    await clean();
    await db.insert(users).values([
      { id: ana, email: "Ana@make-coach.invalid", createdAt: new Date("2026-03-04T05:06:07Z") },
      { id: twins[0], email: "twin@make-coach.invalid" },
      { id: twins[1], email: "TWIN@make-coach.invalid" },
    ]);
    await db
      .insert(workoutTemplates)
      .values({ id: id(10), userId: ana, name: "Push", dayNumber: 1 });
    await db.insert(workoutSessions).values(
      [11, 12].map((n) => ({
        id: id(n),
        userId: ana,
        templateId: id(10),
        status: "Completed" as const,
        completed: true,
        startTime: new Date(),
        endTime: new Date(),
      }))
    );
  });
  afterAll(async () => {
    await clean();
    await pool.end();
  });

  const run = async (...argv: string[]) => {
    const lines: string[] = [];
    const code = await makeCoach(argv, url, (line) => lines.push(line));
    return { code, text: lines.join("\n") };
  };
  const forAna = ["--email", "ana@MAKE-COACH.invalid", "--name", "Coach Ana"];
  const { username, host, pathname } = new URL(url ?? "postgresql://none@none/none");
  const target = `${username}@${host}${pathname}`;
  const applyTo = (id: string) => ["--apply", "--user-id", id, "--confirm", target];
  const profiles = () =>
    db
      .select({ userId: coachProfiles.userId, displayName: coachProfiles.displayName })
      .from(coachProfiles)
      .where(inArray(coachProfiles.userId, everyone));
  const made = [{ userId: ana, displayName: "Coach Ana" }];

  it("shows the account and writes nothing", async () => {
    const { code, text } = await run(...forAna);
    expect(code).toBe(0);
    expect(text).toContain(
      [
        `Account: ${ana}`,
        "Created: 2026-03-04",
        "Workouts: 2",
        `Nothing written. To make this account a coach named "Coach Ana", add --apply --user-id ${ana} --confirm ${target}`,
      ].join("\n")
    );
    expect(await profiles()).toEqual([]);
  });

  it("makes the coach, and a second run changes nothing", async () => {
    const apply = [...forAna, ...applyTo(ana)];
    const first = await run(...apply);
    expect(first.text).toContain('Done. This account is now a coach named "Coach Ana".');
    expect(first.code).toBe(0);
    expect(await profiles()).toEqual(made);

    const second = await run(...apply);
    expect(second.text).toContain("Nothing to do: this account is already that coach.");
    expect(second.code).toBe(0);
    expect(await profiles()).toEqual(made);
  });

  it("refuses an account other than the confirmed one", async () => {
    const { code, text } = await run(...forAna, ...applyTo(twins[0]));
    expect(code).toBe(1);
    expect(text).toContain("Refused: --user-id is not the account with this email.");
    expect(await profiles()).toEqual([]);
  });

  it("refuses an email that no account or more than one account has", async () => {
    for (const [email, count] of [["nobody", 0], ["twin", 2]] as const) {
      const { code, text } = await run(
        ...["--email", `${email}@make-coach.invalid`, "--name", "X"],
        ...applyTo(twins[0])
      );
      expect(code).toBe(1);
      expect(text).toContain(`Refused: ${count} accounts have this email.`);
    }
    // `%` and `_` are characters here, not a pattern.
    expect((await run("--email", "%", "--name", "X")).text).toContain("Refused: 0 accounts");
    expect(await profiles()).toEqual([]);
  });

  it("refuses to rename a coach", async () => {
    await db.insert(coachProfiles).values({ userId: ana, displayName: "Old name" });
    for (const more of [[], applyTo(ana)]) {
      const { code, text } = await run(...forAna, ...more);
      expect(code).toBe(1);
      expect(text).toContain('Refused: this account is already a coach named "Old name".');
    }
    expect(await profiles()).toEqual([{ userId: ana, displayName: "Old name" }]);
  });

  it("runs from the command line on its own variable only", async () => {
    const cli = (env: Record<string, string>) =>
      promisify(execFile)("node_modules/.bin/tsx", ["scripts/make-coach.ts", ...forAna], {
        env: { NODE_ENV: "test", PATH: process.env.PATH!, ...env },
      }).then(
        ({ stdout }) => ({ code: 0, stdout }),
        (error) => ({ code: error.code, stdout: error.stdout })
      );
    const [without, dryRun] = await Promise.all([
      cli({ DATABASE_URL: url! }),
      cli({ MAKE_COACH_DATABASE_URL: url! }),
    ]);
    expect(without).toEqual({
      code: 1,
      stdout: "Refused: set MAKE_COACH_DATABASE_URL.\n",
    });
    expect(dryRun.code).toBe(0);
    expect(dryRun.stdout).toContain(`Account: ${ana}`);
    expect(await profiles()).toEqual([]);
  });

  it("uses the app's own tables, whatever the database looks in first", async () => {
    // Next to the test database, so that two runs on one server do not meet.
    const database = `${pathname.slice(1)}_search_path`;
    const address = new URL(url!);
    address.pathname = `/${database}`;
    const drop = () => db.execute(sql.raw(`drop database if exists ${database} with (force)`));
    await drop();
    await db.execute(sql.raw(`create database ${database}`));
    const client = new Client({ connectionString: address.href });
    try {
      await client.connect();
      // By default Postgres looks in the schema with the user's name first.
      const tables = (schema: string, account: string) => `
        create table ${schema}.users as select '${account}'::uuid as id,
          'ana@make-coach.invalid' as email, now() as created_at;
        create table ${schema}.coach_profiles (user_id uuid, display_name text);
        create table ${schema}.workout_sessions (user_id uuid);`;
      await client.query(`create schema authorization current_user;
        ${tables("public", ana)} ${tables(`"${client.user}"`, twins[0])}
        insert into coach_profiles values ('${ana}', 'Someone else');
        insert into workout_sessions values ('${ana}');`);
      const lines: string[] = [];
      const confirm = `${target.slice(0, -pathname.length)}/${database}`;
      const argv = [...forAna, "--apply", "--user-id", ana, "--confirm", confirm];
      await makeCoach(argv, address.href, (line) => lines.push(line));
      expect(lines).toContain("Workouts: 0");
      expect(lines.at(-1)).toBe('Done. This account is now a coach named "Coach Ana".');
      const { rows } = await client.query("select user_id from public.coach_profiles");
      expect(rows).toEqual([{ user_id: ana }]);
    } finally {
      await client.end();
      await drop();
    }
  });

  it("does not touch another profile", async () => {
    await db.insert(coachProfiles).values({ userId: twins[0], displayName: "Twin" });
    await run(...forAna, ...applyTo(ana));
    const [twin] = await db
      .select()
      .from(coachProfiles)
      .where(eq(coachProfiles.userId, twins[0]));
    expect(twin.displayName).toBe("Twin");
  });
});
