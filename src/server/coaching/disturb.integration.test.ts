import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createTestDatabase } from "@/test/db";
import { createDisturbance } from "./testing/disturb";
import { createHarness, type Call } from "./testing/harness";
import { matrix } from "./testing/matrix";
import { createWorld, type Person } from "./testing/world";

/**
 * A constraint ties these to another column, so none of them can change alone. An
 * answer that uses one of a hidden row is found by the delete, not by the change.
 */
const PROTECTED = [
  "hidden template_exercises.mode",
  "hidden template_exercises.target_seconds",
  "hidden session_exercises.mode",
  "hidden session_exercises.target_seconds",
  "hidden session_sets.status",
  "hidden session_sets.mode",
  "hidden session_sets.actual_seconds",
  "hidden coaching_relationships.status",
  // Always null while the relationship is Active.
  "readable coaching_relationships.invite_token_hash",
  "readable coaching_relationships.ended_at",
  "readable coaching_relationships.invite_expires_at",
];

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
  const world = createWorld(db, "c6000000");
  const harness = createHarness(db, world, matrix);

  beforeEach(async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await world.seed();
    await world.seedAthletes();
  });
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
    side: "coach" | "client";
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
        .filter((path) => path.startsWith("coaching.") && !harness.isMutation(path))
        .map((path): Call => ({ path, caller: client, target: {} })),
    })),
    {
      name: "what a coach reads of everyone at once",
      reader: "coachActive",
      side: "coach",
      clients: [...clients],
      calls: reads.filter(({ target }) => !target.client),
    },
  ];

  it.each(scopes)("$name comes from nothing hidden", async ({ reader, side, clients, calls }) => {
    const disturbance = createDisturbance(db, world, reader, side);
    // Their own rows about people who are not their client now.
    const everyInvite = side === "coach" && clients.length > 1;
    const answers = async () => {
      const all = await Promise.all(calls.map(harness.call));
      return calls.map((call, index) => ({ ...call, ...all[index] }));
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
});
