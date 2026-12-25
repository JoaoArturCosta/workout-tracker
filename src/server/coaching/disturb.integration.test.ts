import { inArray, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { coachNotes } from "@/lib/db/schema";
import { createTestDatabase } from "@/test/db";
import { createDisturbance, type Side } from "./testing/disturb";
import {
  createHarness,
  FEEDBACK,
  isAsClient,
  requiredRefusal,
  WRITES,
  type Call,
} from "./testing/harness";
import { matrix } from "./testing/matrix";
import { createWorld, START_DATE, type Person } from "./testing/world";

/**
 * A constraint ties these to another column, so none of them can change alone. An
 * answer that uses one of a hidden row is found by the delete, not by the change.
 */
const PROTECTED = [
  "hidden template_exercises.mode",
  "hidden template_exercises.target_seconds",
  "hidden session_exercises.mode",
  "hidden session_exercises.target_seconds",
  "readable session_exercises.target_seconds",
  "readable session_sets.mode",
  "hidden session_sets.status",
  "hidden session_sets.mode",
  "hidden session_sets.actual_seconds",
  "hidden coaching_relationships.status",
  // Always null while the relationship is Active.
  "readable coaching_relationships.invite_token_hash",
  "readable coaching_relationships.ended_at",
  "readable coaching_relationships.invite_expires_at",
  // Always null while someone is invited again, and one reader has no other relationship.
  "readable coaching_relationships.consent_version",
  "readable coaching_relationships.consented_at",
  "readable coaching_relationships.accepted_at",
];

/** Every id of the world of this file starts with it, so every hidden row does. */
const BLOCK = "c6000000";

/**
 * The library is the same for everyone, and other test files add to it while this one
 * runs. So a list of exercises is compared by those of this world, and only one of
 * them can say something about a hidden row.
 */
const withoutOtherFiles = (body: string) => {
  const answer = JSON.parse(body);
  const rows: unknown = answer.result?.data;
  if (!Array.isArray(rows)) return answer;
  const isOfOther = (row: { id: string; isCustom?: boolean | null } | null) =>
    row?.isCustom !== undefined && !row.id.startsWith(BLOCK);
  return rows.filter((row) => !isOfOther(row));
};

/**
 * Now, and on the first day of the coaching. On that day the current week, which a
 * request without a date is about, has days that the coach may not read.
 */
const CLOCKS = [new Date(), new Date(`${START_DATE}T12:00:00Z`)];

/** One test changes every column of every row, one at a time. */
const SLOW = 60_000;

/**
 * The matrix looks for values it knows. This looks for any difference: someone reads,
 * everything they may not read changes, and they read the same again.
 */
describe.skipIf(!process.env.TEST_DATABASE_URL)("what someone reads", { timeout: SLOW }, () => {
  const { db, pool } = process.env.TEST_DATABASE_URL
    ? createTestDatabase()
    : ({} as ReturnType<typeof createTestDatabase>);
  const world = createWorld(db, BLOCK);
  const harness = createHarness(db, world, matrix);

  beforeEach(async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await world.seed();
    await world.seedAthletes();
  });
  afterEach(() => void vi.useRealTimers());
  afterAll(async () => {
    vi.restoreAllMocks();
    await world.clean();
    await pool.end();
  });

  const reads = harness.paths
    .filter((path) => path.startsWith("coach.") && !harness.isMutation(path))
    .flatMap((path) =>
      harness.targetsOf(path).map((target): Call => ({ path, caller: "coachActive", target }))
    );
  const clients = ["client", "sibling"] as const;
  const scopes: {
    name: string;
    reader: Person;
    side: Side;
    clients: Person[];
    calls: Call[];
  }[] = [
    ...clients.map((client) => ({
      name: `what a coach reads of ${client}`,
      reader: "coachActive" as const,
      side: "coach" as const,
      clients: [client],
      calls: reads.filter(({ target }) => target.client === client),
    })),
    ...clients.map((client) => ({
      name: `what ${client} reads`,
      reader: client,
      side: "client" as const,
      clients: [client],
      calls: harness.paths
        .filter((path) => isAsClient(path) && path !== FEEDBACK && !harness.isMutation(path))
        .flatMap((path) =>
          harness.targetsOf(path).map((target): Call => ({ path, caller: client, target }))
        ),
    })),
    ...(["client", "sibling", "formerClient", "returningClient"] as const).map((client) => ({
      name: `what ${client} reads of their feedback`,
      reader: client,
      side: "feedback" as const,
      clients: [client],
      calls: harness
        .targetsOf(FEEDBACK)
        .map((target): Call => ({ path: FEEDBACK, caller: client, target })),
    })),
    // Everyone's templates, so that a refusal depends on nothing hidden either.
    ...clients.map((client) => ({
      name: `what ${client} reads of templates`,
      reader: client,
      side: "athlete" as const,
      clients: [client],
      calls: harness.paths
        .filter((path) => path.startsWith("template.") && !harness.isMutation(path))
        .flatMap((path) =>
          harness.targetsOf(path).map((target): Call => ({ path, caller: client, target }))
        ),
    })),
    {
      name: "what a coach reads of everyone at once",
      reader: "coachActive",
      side: "coach",
      clients: [...clients],
      calls: reads.filter(({ target }) => !target.client),
    },
  ];

  it("knows which templates and workouts a coach may read", async () => {
    const { isReadable } = createDisturbance(db, world, "coachActive", "coach");
    const rows = await harness.storedRows();
    const read = (table: string, column: string) =>
      rows
        .filter((row) => row.table === table && isReadable(row, ["client"]))
        .map(({ row }) => row[column]);
    // Not the one before the start, not the Discarded one, and nobody else's.
    const text = `${BLOCK}-client-workout-shared`;
    expect(read("workout_sessions", "template_name")).toEqual([text]);
    expect(read("session_exercises", "exercise_name")).toEqual([`${text}-exercise`]);
    expect(read("session_sets", "id")).toEqual([world.athleteIds.client.sessionSetId]);
    const { templateId, coachedTemplateId, formerTemplateId } = world.athleteIds.client;
    expect(read("workout_templates", "id").sort()).toEqual(
      [templateId, coachedTemplateId, formerTemplateId].sort()
    );
  });

  // The weekly one belongs to the right relationship, so only its week hides it.
  it("holds a check-in from before the start for hidden", async () => {
    const { isReadable } = createDisturbance(db, world, "coachActive", "coach");
    const rows = (await harness.storedRows()).filter((row) => isReadable(row, ["client"]));
    const read = (table: string) => rows.filter((row) => row.table === table);
    expect(read("daily_checkins").map(({ row }) => row.local_date)).toEqual([START_DATE]);
    expect(read("weekly_checkins").map(({ row }) => row.id)).toEqual([
      world.weeklyId("active", 0),
    ]);
  });

  it("holds a draft for hidden from the client, and a review from before the start from both", async () => {
    const rows = (await harness.storedRows()).filter(({ table }) => table === "weekly_reviews");
    const read = (reader: Person, side: Side) => {
      const { isReadable } = createDisturbance(db, world, reader, side);
      return rows.filter((row) => isReadable(row, ["client"])).map(({ row }) => row.id).sort();
    };
    const [started, , current] = ([0, 1, 2] as const).map((n) => world.reviewId("active", n));
    expect(read("coachActive", "coach")).toEqual([started, current]);
    expect(read("client", "client")).toEqual([started]);
    expect(read("client", "athlete")).toEqual([]);
    // Every one that was published, by each coach. Only the draft of now is hidden.
    const published = (["ended", "invited", "active"] as const).flatMap((name) =>
      ([0, 1, 2] as const).map((n) => world.reviewId(name, n))
    );
    expect(read("client", "feedback")).toEqual(
      published.filter((id) => id !== current).sort()
    );
  });

  it.each(scopes)("$name comes from nothing hidden", async ({ reader, side, clients, calls }) => {
    const disturbance = createDisturbance(db, world, reader, side);
    // Their own rows about people who are not their client now.
    const everyInvite = side === "coach" && clients.length > 1;
    const answers = async () => {
      const found = [];
      for (const now of CLOCKS) {
        vi.useFakeTimers({ toFake: ["Date"], now });
        const all = await Promise.all(calls.map(harness.call));
        found.push(
          ...calls.map((call, index) => ({
            ...call,
            now,
            ...all[index],
            body: withoutOtherFiles(all[index].body),
          }))
        );
      }
      return found;
    };
    const before = await answers();
    expect(before.length).toBeGreaterThan(0);
    for (const path of new Set(calls.map(({ path }) => path))) {
      const works = before.some((one) => one.path === path && one.status === 200);
      expect({ path, works }).toEqual({ path, works: true });
    }

    const rows = await harness.storedRows();
    const unchanged = await disturbance.change(rows, clients, everyInvite);
    expect(harness.changedRows(rows, await harness.storedRows()).length).toBeGreaterThan(
      rows.length
    );
    expect(await answers()).toEqual(before);
    expect(unchanged.filter((column) => !PROTECTED.includes(column))).toEqual([]);

    await disturbance.remove(rows, clients, everyInvite);
    expect((await harness.storedRows()).length).toBeLessThan(rows.length / 2);
    expect(await answers()).toEqual(before);
  });

  // The one id of a relationship that a client sends and that decides where health data
  // goes. A different answer for one of them would say that it exists.
  it.each(["client", "sibling"] as const)(
    "%s is told the same about every relationship that is not their Active one",
    async (caller) => {
      await world.sendLastWeek();
      const { change, remove } = createDisturbance(db, world, caller, "client");
      const path = "checkin.saveWeek";
      const calls = harness
        .targetsOf(path)
        .filter(({ empty }) => !empty)
        .map((target): Call => ({ path, caller, target }));
      const refused = calls.filter((one) => requiredRefusal(one));
      expect(refused).toHaveLength(calls.length - 1);
      const answers = async () => {
        const all = await Promise.all(refused.map(harness.call));
        return [...new Set(all.map((answer) => JSON.stringify(answer)))];
      };
      const before = await answers();
      expect(before).toHaveLength(1);
      expect(before[0]).toContain('"status":404');

      const rows = await harness.storedRows();
      await change(rows, [caller], false);
      expect(await answers()).toEqual(before);
      await remove(rows, [caller], false);
      expect(await answers()).toEqual(before);
      // The one that is theirs still works, so the answers above are refusals.
      const own = calls.filter((one) => !requiredRefusal(one)).map(harness.call);
      expect((await Promise.all(own)).map(({ status }) => status)).toEqual([200]);
    }
  );

  /**
   * What a client must learn nothing about. The dates are close to today, because an
   * answer can depend on whether a payment is due or a note is new.
   */
  const NOTES: [string, Partial<Record<keyof typeof coachNotes.$inferInsert, unknown>> | null][] = [
    ["were saved just now", { updatedAt: sql`now()` }],
    ["have a payment due in three days", { nextPaymentDate: sql`current_date + 3` }],
    ["have a payment that is overdue", { nextPaymentDate: sql`current_date - 1` }],
    ["have no payment date", { nextPaymentDate: null }],
    ["have another plan name", { planLabel: "Another, longer plan name" }],
    ["are longer", { notes: "Another note. ".repeat(20) }],
    ["are empty", { planLabel: null, notes: null }],
    ["are gone", null],
  ];
  const ofThisWorld = inArray(coachNotes.relationshipId, Object.values(world.relationship));

  /**
   * Here only the notes change, so this can ask everything that is not a coach's
   * request, from every router. A save repeats the same values, so its answer says
   * only whether it was let through.
   */
  it.each(["client", "sibling", "returningClient", "formerClient"] as const)(
    "nothing %s gets depends on the coach's notes",
    async (caller) => {
      const calls = harness.paths
        .filter((path) => !path.startsWith("coach."))
        .filter(
          (path) =>
            !harness.isMutation(path) || path === "coaching.invite.read" || path in WRITES
        )
        .flatMap((path) => harness.targetsOf(path).map((target): Call => ({ path, caller, target })))
        .filter(({ target }) => (target.athlete ?? caller) === caller)
        // They run at the same time, so two saves must not differ in what they send.
        .filter(({ path, target }) => !harness.isMutation(path) || !target.empty);
      const answers = async () => {
        const all = await Promise.all(calls.map(harness.call));
        return calls.map((call, index) => ({
          ...call,
          ...all[index],
          body: withoutOtherFiles(all[index].body),
        }));
      };
      await world.sendLastWeek();
      // One answer holds the time.
      vi.useFakeTimers({ toFake: ["Date"], now: new Date() });
      await answers();
      const before = await answers();
      const works = (path: string) =>
        before.some((one) => one.path === path && one.status === 200);
      // Who has no coach has no intake to save, and no week to read or to send.
      const isRefused = (path: string) =>
        calls.every((one) => one.path !== path || requiredRefusal(one) !== null);
      const paths = [...new Set(calls.map(({ path }) => path))];
      expect(paths.filter((path) => !works(path))).toEqual(paths.filter(isRefused));
      expect(paths.some(isRefused)).toBe(caller !== "client" && caller !== "sibling");

      for (const [what, change] of NOTES) {
        const { rowCount } = await (change
          ? db.update(coachNotes).set(change as object).where(ofThisWorld)
          : db.delete(coachNotes).where(ofThisWorld));
        expect(rowCount).toBeGreaterThan(5);
        expect({ what, answers: await answers() }).toEqual({ what, answers: before });
      }
    }
  );
});
