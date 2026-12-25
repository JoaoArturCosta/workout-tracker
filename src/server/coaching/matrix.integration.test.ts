import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { createTestDatabase } from "@/test/db";
import {
  createHarness,
  personalTables,
  requiredRefusal,
  type Call,
  type Caller,
  type Matrix,
} from "./testing/harness";
import { matrix } from "./testing/matrix";
import { createWorld, type Person } from "./testing/world";

/**
 * One test makes many calls and seeds again after each write. A test that runs
 * out of time goes on writing, and the next one then fails for no reason. The
 * slowest one takes a minute on a busy machine.
 */
const SLOW = 180_000;

/**
 * Who may reach whose data, for every procedure the server has. A new procedure
 * needs a line in `testing/matrix.ts`, which says how to build its input. The
 * harness makes the calls and knows the rules.
 */
describe.skipIf(!process.env.TEST_DATABASE_URL)("access matrix", { timeout: SLOW }, () => {
  const { db, pool } = process.env.TEST_DATABASE_URL
    ? createTestDatabase()
    : ({} as ReturnType<typeof createTestDatabase>);
  const world = createWorld(db, "c2000000");
  const harness = createHarness(db, world, matrix);
  const { call, storedRows, changedRows, leaksIn, mayChange } = harness;
  const people = Object.keys(world.person) as Person[];
  const callers: Caller[] = ["signedOut", ...people];

  /** Puts everything back. Some columns get a new random value or time. */
  const seedAll = async () => {
    await world.seed();
    await world.seedAthletes();
    return storedRows();
  };

  beforeAll(async () => {
    // Several services log a refusal they expect.
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await seedAll();
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await world.clean();
    await pool.end();
  });

  const callsTo = (path: (typeof harness.paths)[number], from: Caller[]) =>
    harness
      .targetsOf(path)
      .flatMap((target) => from.map((caller): Call => ({ path, caller, target })));

  it("has a line for every procedure", () => {
    expect(Object.keys(matrix).sort()).toEqual([...harness.paths].sort());
  });

  it("lets the harness choose every id, date and empty field of a coach's request", () => {
    const paths = harness.paths.filter(harness.isCoaching);
    expect(paths.flatMap((path) => harness.hardCoded(path))).toEqual([]);
  });

  it("finds an id and a date that a line wrote itself", () => {
    const own = "11111111-1111-4111-8111-111111111111";
    const get = (clientId: string, more: object) => ({ clientId, ...more });
    const hardCoded = (line: Matrix["coach.clients.get"]) =>
      createHarness(db, world, { ...matrix, "coach.clients.get": line }).hardCoded(
        "coach.clients.get"
      );
    expect(
      hardCoded(({ clientId, date }) => get(clientId, { from: `${date}T00:00:00Z` }))
    ).toEqual([]);
    expect(hardCoded(({ clientId }) => get(clientId, { id: own }))).toEqual([own]);
    expect(hardCoded(({ clientId }) => get(clientId, { from: "2026-01-01" }))).toEqual([
      "2026-01-01",
    ]);
  });

  // A procedure may do something else without a value. So a line always sends one, and
  // the harness calls it again without.
  it("calls a coaching procedure with and without every field that may be empty", () => {
    const empties = (path: Call["path"], lines: Partial<Matrix> = {}) => {
      const targets = createHarness(db, world, { ...matrix, ...lines }).targetsOf(path);
      return [...new Set(targets.map(({ empty = [] }) => JSON.stringify(empty)))];
    };
    const date = [{ field: "date", as: "null" }];
    expect(empties("coach.checkins.week")).toEqual(["[]", JSON.stringify(date)]);
    expect(empties("coach.clients.get")).toEqual(["[]"]);
    // At least one value of a day is needed, so one is left out at a time.
    expect(empties("checkin.saveDay")).toHaveLength(1 + 1 + 8);

    const line: Matrix["coach.checkins.week"] = ({ clientId }) => ({ clientId, date: null });
    const wrong = createHarness(db, world, { ...matrix, "coach.checkins.week": line });
    expect(wrong.hardCoded("coach.checkins.week")).toEqual(["no date"]);
  });

  it("has a marker in every table that leads to a person", async () => {
    const rows = await storedRows();
    const markers = world.markers.filter(({ about }) => about !== "accountId");
    for (const table of personalTables()) {
      const text = JSON.stringify(rows.filter((row) => row.table === table));
      const marked = markers.filter(({ values }) =>
        values.some((value) => text.includes(value))
      );
      const owners = new Set(marked.map(({ owner }) => owner));
      // The caller's own client, their other client, and another coach's.
      const needed: Person[] =
        ["coach_profiles", "coaching_relationships", "coach_notes"].includes(table)
          ? ["coachActive", "coachEnded", "coachOther"]
          : ["client", "sibling", "otherClient"];
      expect({ table, missing: needed.filter((name) => !owners.has(name)) }).toEqual({
        table,
        missing: [],
      });
    }
    // A marker that no row holds would prove nothing.
    const stored = JSON.stringify(rows);
    const absent = world.markers
      .flatMap(({ values }) => values)
      .filter((value) => !stored.includes(value));
    expect(absent).toEqual([]);
  });

  it("lets a coach's answer hold no account id but the client's", () => {
    const body = JSON.stringify(world.person);
    const idsLeft = (path: Call["path"], target: Call["target"]) => {
      const leaks = leaksIn({ path, caller: "coachActive", target }, { status: 200, body, code: null });
      return people.filter((name) => !leaks.includes(world.person[name]));
    };
    expect(idsLeft("coach.programme.exercises", { client: "client" })).toEqual(["client"]);
    expect(idsLeft("coach.programme.exercises", { client: "formerClient" })).toEqual([]);
    expect(idsLeft("coach.clients.list", {})).toEqual(["client", "sibling"]);
  });

  describe("coaching", () => {
    it.each(harness.paths.filter(harness.isCoaching))("%s", async (path) => {
      const calls = callsTo(path, callers);
      const problems: unknown[] = [];
      let seeded = await storedRows();

      const refused = calls.filter((one) => requiredRefusal(one));
      const answers = await Promise.all(refused.map(call));
      refused.forEach((one, index) => {
        const { code, status } = answers[index];
        const required = requiredRefusal(one);
        if (code !== required) problems.push({ ...one, required, code, status });
        problems.push(...leaksIn(one, answers[index]).map((leak) => ({ ...one, leak })));
      });
      const changed = changedRows(seeded, await storedRows());
      if (changed.length > 0) problems.push({ refusedCallsChanged: changed });

      let succeeded = 0;
      for (const one of calls.filter((one) => !requiredRefusal(one))) {
        const answer = await call(one);
        const { status, code } = answer;
        if (status === 200) succeeded++;
        else {
          // The state of the row may still refuse it, or the row is of another
          // athlete than the client. Nothing else may.
          const { client, athlete } = one.target;
          const notTheirs = client && athlete && athlete !== client && status === 404;
          if (status !== 409 && status !== 412 && !notTheirs) {
            problems.push({ ...one, status, code });
          }
        }
        problems.push(...leaksIn(one, answer).map((leak) => ({ ...one, leak })));
        if (!harness.isMutation(path)) continue;
        const rows = changedRows(seeded, await storedRows());
        const wrong = rows.filter((row) => status !== 200 || !mayChange(one, row));
        if (wrong.length > 0) problems.push({ ...one, wrong });
        if (rows.length > 0) seeded = await seedAll();
      }
      expect(problems).toEqual([]);
      expect(succeeded).toBeGreaterThan(0);
    });
  });

  // They take their athlete from the session. No relationship opens them.
  describe("athlete", () => {
    it.each(harness.paths.filter((path) => !harness.isCoaching(path)))(
      "%s",
      async (path) => {
        const calls = callsTo(path, ["signedOut", "client", "coachActive", "coachOther"]);
        const others = calls.filter(({ caller, target }) => target.athlete !== caller);
        const problems: unknown[] = [];
        const before = await storedRows();
        for (const one of others) {
          const answer = await call(one);
          const { status, code } = answer;
          const required = requiredRefusal(one);
          if (required ? code !== required : status === 400 || status >= 500) {
            problems.push({ ...one, required, status, code });
          }
          problems.push(...leaksIn(one, answer).map((leak) => ({ ...one, leak })));
        }
        // Their own rows may still hold something of a coach, or not be theirs to change.
        for (const one of calls.filter((one) => !others.includes(one))) {
          const required = requiredRefusal(one);
          if (harness.isMutation(path) && !required) continue;
          const answer = await call(one);
          if (required && answer.code !== required) {
            problems.push({ ...one, required, code: answer.code });
          }
          problems.push(...leaksIn(one, answer).map((leak) => ({ ...one, leak })));
        }
        const rows = changedRows(before, await storedRows());
        const wrong = rows.filter(
          (row) => !others.some((one) => !requiredRefusal(one) && mayChange(one, row))
        );
        if (wrong.length > 0) problems.push({ wrong });
        expect(problems).toEqual([]);

        // The same input works for its owner, so the answers above are refusals.
        if (!harness.isMutation(path)) {
          const own = calls.find(
            ({ caller, target }) =>
              caller === "client" && (target.athlete ?? caller) === caller
          );
          expect(own && (await call(own)).status).toBe(200);
        }
      }
    );
  });
});
