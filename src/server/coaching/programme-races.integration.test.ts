import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { exercises } from "@/lib/db/schema";
import { appRouter } from "@/server/api/root";
import { createTestRuntime } from "@/server/effect/testing";
import { createTestContext } from "@/test/server-context";
import { createWorld, type Person } from "./testing/world";

/** Enough to catch a lost lock most times. `RACE_ROUNDS=200` is the long run. */
const ROUNDS = Number(process.env.RACE_ROUNDS ?? 20);

describe.skipIf(!process.env.TEST_DATABASE_URL)("programme writes at the same time", () => {
  const { db, pool } = process.env.TEST_DATABASE_URL
    ? createTestRuntime()
    : ({} as ReturnType<typeof createTestRuntime>);
  const world = createWorld(db, "ce000000");
  const { person, athleteIds } = world;
  const own = athleteIds.client;
  const second = "ce000000-0000-4000-8000-00000000eeee";
  const secondExercise = {
    id: second,
    userId: person?.client,
    name: "Second",
    muscleGroup: "back" as const,
    isCustom: true,
  };
  const deviceId = "ce000000-0000-4000-8000-00000000dddd";

  beforeEach(async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await world.seed();
    await world.seedAthletes();
    await db.insert(exercises).values(secondExercise);
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await world.clean();
    await pool.end();
  });

  const as = (name: Person) =>
    appRouter.createCaller(createTestContext({ db, userId: person[name] }));
  const item = (exerciseId: string, orderIndex: number) => ({
    exerciseId,
    orderIndex,
    sets: 2,
    mode: "Reps" as const,
    repsMin: 5,
    repsMax: 8,
  });

  /** How often each call ended in each way. A deadlock or a 500 has its own line. */
  const tally = () => {
    const seen: Record<string, number> = {};
    const note = async <A>(what: string, call: Promise<A>) => {
      const [outcome, value] = await call.then(
        (answer) => ["ok", answer] as const,
        (error: { code?: string; cause?: { code?: string } }) =>
          [`${error.code} ${error.cause?.code}`, null] as const
      );
      const line = `${what}: ${outcome}`;
      seen[line] = (seen[line] ?? 0) + 1;
      return value;
    };
    return { seen, note };
  };

  it("a start gets the exercises of one save, never a mix or a 500", async () => {
    const client = as("client");
    const { seen, note } = tally();
    const plans = [
      [own.exerciseId, second],
      [second, own.exerciseId],
    ];
    const save = (round: number) =>
      client.template.update({
        id: own.templateId,
        data: { exercises: plans[round % 2].map(item) },
      });
    await save(1);
    for (let round = 0; round < ROUNDS; round++) {
      const [, workout] = await Promise.all([
        note("save", save(round)),
        note("start", client.session.start({ templateId: own.templateId, deviceId })),
      ]);
      expect(plans).toContainEqual(workout?.occurrences.map(({ exerciseId }) => exerciseId));
    }
    expect(seen).toEqual({ "save: ok": ROUNDS, "start: ok": ROUNDS });
  }, 60_000);

  it("a delete and a save of the same exercise never deadlock", async () => {
    const client = as("client");
    const { seen, note } = tally();
    for (let round = 0; round < ROUNDS; round++) {
      await db.insert(exercises).values(secondExercise).onConflictDoNothing();
      const rows = round % 3 ? [second, own.exerciseId] : [own.exerciseId];
      const save = () =>
        client.template.update({
          id: own.templateId,
          data: { exercises: rows.map(item) },
        });
      await Promise.all([
        note("save", save()),
        note("delete", client.exercise.delete({ id: second })),
        note("save", save()),
      ]);
      const { template_exercises } = await client.template.getById({ id: own.templateId });
      expect(template_exercises.every(({ exercise }) => exercise)).toBe(true);
    }
    const {
      "save: ok": saved = 0,
      "save: NOT_FOUND EXERCISE_NOT_AVAILABLE": late = 0,
      "delete: ok": deleted = 0,
      "delete: CONFLICT EXERCISE_IN_USE": refused = 0,
      ...rest
    } = seen;
    expect(rest).toEqual({});
    expect([saved + late, deleted + refused]).toEqual([2 * ROUNDS, ROUNDS]);
  }, 60_000);

  it("two starts leave one Active workout, and the other is told so", async () => {
    const client = as("client");
    const { seen, note } = tally();
    const start = () =>
      note("start", client.session.start({ templateId: own.templateId, deviceId }));
    for (let round = 0; round < ROUNDS; round++) {
      const workouts = (await Promise.all([start(), start()])).filter(Boolean);
      expect(workouts.map((workout) => workout?.id)).toContain(
        (await client.session.getCurrent())?.id
      );
    }
    const { "start: ok": ok, "start: CONFLICT ACTIVE_WORKOUT_EXISTS": late = 0, ...rest } =
      seen;
    expect(rest).toEqual({});
    expect(ok + late).toBe(2 * ROUNDS);
  }, 60_000);
});
