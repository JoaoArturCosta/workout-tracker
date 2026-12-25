import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promisify } from "node:util";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { columnsWith, compare, rowsOf, snapshot } from "@/server/account/testing/rows";
import { appRouter } from "@/server/api/root";
import { createWorld, type Person, type World } from "@/server/coaching/testing/world";
import { removeCoach } from "../../scripts/remove-coach";
import { ownDatabase } from "./scratch-database";
import { createTestContext } from "./server-context";

const BLOCK = "cc000000";
const NO_CHANGE = { removed: [], added: [], changed: [] };

describe.skipIf(!process.env.TEST_DATABASE_URL)("remove-coach", () => {
  const database = `remove_coach_${process.pid}`;
  let own: Awaited<ReturnType<typeof ownDatabase>>;
  let world: World;
  let address: string;
  let target: string;

  beforeAll(async () => {
    own = await ownDatabase(database);
    world = createWorld(own.db, BLOCK);
    const url = new URL(process.env.TEST_DATABASE_URL!);
    url.pathname = database;
    address = url.href;
    target = `${url.username}@${url.host}/${database}`;
  }, 60_000);
  beforeEach(async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await own.pool.query("truncate deleted_accounts, verification_tokens");
    await world.seed();
    await world.seedAthletes();
  }, 60_000);
  afterAll(async () => {
    vi.restoreAllMocks();
    await own?.remove();
  });

  const run = async (name: Person, ...more: string[]) => {
    const lines: string[] = [];
    const argv = ["--email", `${name.toUpperCase()}@${BLOCK}.invalid`, ...more];
    const code = await removeCoach(argv, address, (line) => lines.push(line));
    return { code, text: lines.join("\n") };
  };
  const applyTo = (name: Person) => [
    ...["--apply", "--user-id", world.person[name], "--confirm", target],
  ];
  const caller = (name: Person) =>
    appRouter.createCaller(createTestContext({ db: own.db, userId: world.person[name] }));

  /**
   * `coachOther` after their client ended it, who was also a client of `coachEnded`, and
   * whose exercise is in a template of the client.
   */
  const prepare = async () => {
    const { person, relationship, athleteIds } = world;
    const { pool } = own;
    await caller("otherClient").coaching.end({ relationshipId: relationship.other });
    const asClient = randomUUID();
    await pool.query(
      `insert into coaching_relationships (id, coach_id, client_id, status, client_label,
          start_date, checkin_weekday, time_zone, consent_version, consented_at, accepted_at)
        values ($1, $2, $3, 'Active', 'Label', '2026-12-01', 1, 'UTC', 'x', now(), now())`,
      [asClient, person.coachEnded, person.coachOther]
    );
    await pool.query(
      "insert into client_profiles (relationship_id, goal, updated_at) values ($1, 'Their own goal', now())",
      [asClient]
    );
    await pool.query("update workout_templates set coach_relationship_id = $1 where id = $2", [
      asClient,
      athleteIds.coachOther.templateId,
    ]);
    const [shared, trained, unused] = [randomUUID(), randomUUID(), randomUUID()];
    await pool.query(
      `insert into exercises (id, user_id, name, muscle_group, is_custom)
        values ($1, $4, 'Shared', 'back', null), ($2, $4, 'Unused', 'back', true),
          ($3, $4, 'Trained', 'back', true)`,
      [shared, unused, trained, person.coachOther]
    );
    // The client trained with it once, and no template has it any more.
    await pool.query(
      `insert into session_exercises (session_id, exercise_id, exercise_name, order_index, mode, reps_min, reps_max)
        values ($1, $2, 'Trained', 7, 'Reps', 5, 8)`,
      [athleteIds.otherClient.sessionId, trained]
    );
    await pool.query(
      `insert into template_exercises (template_id, exercise_id, order_index, sets, mode, reps_min, reps_max)
        values ($1, $2, 7, 1, 'Reps', 5, 8), ($3, $2, 7, 1, 'Reps', 5, 8)`,
      [athleteIds.otherClient.templateId, shared, athleteIds.coachOther.templateId]
    );
    await pool.query("insert into verification_tokens values ($1, 'theirs', now())", [
      `coachOther@${BLOCK}.invalid`,
    ]);
    return { shared, trained };
  };

  it("shows what would go and what stays, and writes nothing", async () => {
    await prepare();
    const before = await snapshot(own.pool);
    const { code, text } = await run("coachOther");
    expect(text).toContain(
      [
        `Account: ${world.person.coachOther}`,
        "Goes:",
        "  Workouts: 3",
        "  Templates: 3",
        "  Check-in days: 3",
        "  Coaching as someone's client: 1",
        "  Devices: 1",
        "  Sign-ins: 1",
        "  Sessions: 1",
        "  Exercises that nobody else uses: 2",
        "  The name, the email address, the picture and the settings",
        "Stays:",
        "  Clients, with their check-ins, reviews and records of consent: 1",
        "  Exercises that others use, without an owner: 2",
        "  The empty account, which the rows of the clients name",
        `Nothing written. To remove this coach, add --apply --user-id ${world.person.coachOther} --confirm ${target}`,
      ].join("\n")
    );
    expect(code).toBe(0);
    expect(compare(before, await snapshot(own.pool))).toEqual(NO_CHANGE);
  });

  it("removes everything of the coach, and nothing of a client", async () => {
    const { shared, trained } = await prepare();
    const { pool } = own;
    const userId = world.person.coachOther;
    const before = await snapshot(pool);
    // What hangs on the coach's side of a relationship is the client's.
    const kept = new Set([
      `users ${userId}`,
      `coach_profiles ${userId}`,
      `exercises ${shared}`,
      `exercises ${trained}`,
      ...(await rowsOf(pool, before, world.person.otherClient)),
    ]);
    const theirs = (await rowsOf(pool, before, userId)).filter((row) => !kept.has(row));
    const { code, text } = await run("coachOther", ...applyTo("coachOther"));
    // The operator keeps this line for a restore.
    expect(text.split("\n").at(-1)).toBe(
      `Coach removed: ${userId}. Keep this id: after a restored backup they have to go again.`
    );
    expect(code).toBe(0);

    const after = await snapshot(pool);
    const { removed, added, changed } = compare(before, after);
    expect(removed).toEqual(
      [...theirs, `verification_tokens coachOther@${BLOCK}.invalid|theirs`].sort()
    );
    expect(new Set(removed.map((row) => row.split(" ")[0]))).toContain("client_profiles");
    expect(added).toEqual([]);
    expect(changed.map(({ name, to }) => ({ name, to }))).toEqual(
      expect.arrayContaining([
        {
          name: `users ${userId}`,
          to: {
            id: userId,
            created_at: expect.anything(),
            name: null,
            email: null,
            email_verified: null,
            image: null,
            locale: null,
            time_zone: null,
            removed_at: expect.anything(),
          },
        },
        {
          name: `coach_profiles ${userId}`,
          to: { user_id: userId, created_at: expect.anything(), display_name: "Removed" },
        },
        {
          name: `exercises ${shared}`,
          to: expect.objectContaining({ name: "Shared", user_id: null, is_custom: true }),
        },
        {
          name: `exercises ${trained}`,
          to: expect.objectContaining({ name: "Trained", user_id: null, is_custom: true }),
        },
      ])
    );
    expect(changed).toHaveLength(4);
    const texts = [`coachOther@${BLOCK}`, `${BLOCK}-coachOther-`, "Their own goal", "Unused"];
    expect(await columnsWith(pool, texts)).toEqual([]);

    // The client still has their plan, with the exercise of the coach.
    const { templateId } = world.athleteIds.otherClient;
    const template = await caller("otherClient").template.getById({ id: templateId });
    expect(template.template_exercises).toHaveLength(2);
    // Only a deletion of the app writes a record, and only that makes a device forget.
    expect((await pool.query("select from deleted_accounts")).rowCount).toBe(0);

    for (const more of [["--user-id", userId], applyTo("coachOther")]) {
      const again = await run("coachOther", ...more);
      expect(again.text).toContain(`This coach is already removed: ${userId}`);
      expect(again.code).toBe(0);
    }
    const byAddress = await run("coachOther");
    expect(byAddress.text).toContain("Refused: 0 accounts have this email.");
    expect(byAddress.text).toContain("add --user-id <id>");
    expect(byAddress.code).toBe(1);
    expect(compare(after, await snapshot(pool))).toEqual(NO_CHANGE);
  });

  it.each([
    ["coachOther", "1 of their clients and invites are still open."],
    ["coachInvited", "2 of their clients and invites are still open."],
    ["coachNone", "this account never had a client. Its owner can delete it in the app."],
    ["solo", "this account never had a client. Its owner can delete it in the app."],
  ] as const)("refuses %s", async (name, reason) => {
    const before = await snapshot(own.pool);
    for (const more of [[], applyTo(name)]) {
      const { code, text } = await run(name, ...more);
      expect(text).toContain(`Refused: ${reason}`);
      expect(code).toBe(1);
    }
    expect(compare(before, await snapshot(own.pool))).toEqual(NO_CHANGE);
  });

  it("refuses an account other than the confirmed one, or two with the address", async () => {
    await own.pool.query("update users set email = $1 where id = $2", [
      `SOLO@${BLOCK}.invalid`,
      world.person.client,
    ]);
    const before = await snapshot(own.pool);
    const wrong = await run("coachEnded", ...applyTo("coachOther"));
    expect(wrong.text).toContain("Refused: --user-id is not the account with this email.");
    expect((await run("solo", ...applyTo("solo"))).text).toContain(
      "Refused: 2 accounts have this email."
    );
    expect(compare(before, await snapshot(own.pool))).toEqual(NO_CHANGE);
  });

  it("runs from the command line on its own variable only", async () => {
    const cli = (env: Record<string, string>) =>
      promisify(execFile)(
        "node_modules/.bin/tsx",
        ["scripts/remove-coach.ts", "--email", `coachEnded@${BLOCK}.invalid`],
        { env: { NODE_ENV: "test", PATH: process.env.PATH!, ...env } }
      ).then(
        ({ stdout }) => ({ code: 0, stdout }),
        (error) => ({ code: error.code, stdout: error.stdout })
      );
    const [without, dryRun] = await Promise.all([
      cli({ DATABASE_URL: address }),
      cli({ REMOVE_COACH_DATABASE_URL: address }),
    ]);
    expect(without).toEqual({ code: 1, stdout: "Refused: set REMOVE_COACH_DATABASE_URL.\n" });
    expect(dryRun.stdout).toContain(`Account: ${world.person.coachEnded}`);
    expect(dryRun.code).toBe(0);
  });
});
