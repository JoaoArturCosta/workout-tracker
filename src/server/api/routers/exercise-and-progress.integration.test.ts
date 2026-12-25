import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq, inArray } from "drizzle-orm";

import type { Database } from "@/lib/db";
import {
  exercises,
  templateExercises,
  users,
  workoutSessions,
  workoutTemplates,
} from "@/lib/db/schema";
import { startWorkout } from "@/server/workouts/start-workout";
import { removeUsers } from "@/test/remove-users";
import { createTestContext, createUnauthenticatedTestContext } from "@/test/server-context";
import { createTestDatabase } from "@/test/db";
import { exerciseRouter } from "./exercise";
import { progressRouter } from "./progress";
import { sessionRouter } from "./session";

const me = "60000000-0000-4000-8000-000000000001";
const them = "60000000-0000-4000-8000-000000000002";
const exerciseId = "60000000-0000-4000-8000-000000000003";
const templateId = "60000000-0000-4000-8000-000000000004";

describe.skipIf(!process.env.TEST_DATABASE_URL)("exercise and progress routers", () => {
  let db: Database;
  let pool: ReturnType<typeof createTestDatabase>["pool"];

  beforeAll(() => {
    ({ db, pool } = createTestDatabase());
  });

  const clean = () => removeUsers(db, [me, them]);
  beforeEach(async () => {
    await clean();
    await db.insert(users).values([
      { id: me, email: "me-flows@example.test" },
      { id: them, email: "them-flows@example.test" },
    ]);
    await db.insert(exercises).values({
      id: exerciseId,
      userId: me,
      name: "Row",
      muscleGroup: "back",
      equipment: "Cable",
      isCustom: true,
    });
  });
  afterAll(async () => {
    await clean();
    await pool.end();
  });

  const exercise = (userId: string) =>
    exerciseRouter.createCaller(createTestContext({ db, userId }));

  it("clears the equipment, or leaves it alone when it is not sent", async () => {
    await exercise(me).update({ id: exerciseId, data: { name: "Low row" } });
    const read = () => db.select().from(exercises).where(eq(exercises.id, exerciseId));
    expect(await read()).toMatchObject([{ name: "Low row", equipment: "Cable" }]);
    await exercise(me).update({ id: exerciseId, data: { equipment: null } });
    expect(await read()).toMatchObject([{ name: "Low row", equipment: null }]);
  });

  it("answers 'not found' for an exercise of someone else", async () => {
    const notFound = { code: "NOT_FOUND" };
    await expect(
      exercise(them).update({ id: exerciseId, data: { name: "Mine now" } })
    ).rejects.toMatchObject(notFound);
    await expect(exercise(them).delete({ id: exerciseId })).rejects.toMatchObject(notFound);
  });

  const stored = () => db.select().from(exercises).where(eq(exercises.id, exerciseId));
  const refusal = (call: Promise<unknown>) =>
    call.then(
      () => "ok",
      (error: { code?: string; cause?: { code?: string } }) =>
        `${error.code} ${error.cause?.code}`
    );
  /** A template of `userId` that uses the exercise. */
  const addTemplate = async (userId: string) => {
    await db
      .insert(workoutTemplates)
      .values({ id: templateId, userId, name: "Pull", dayNumber: 1 });
    await db.insert(templateExercises).values({
      templateId,
      exerciseId,
      orderIndex: 0,
      sets: 1,
      repsMin: 5,
      repsMax: 8,
    });
  };
  /** A finished workout of `userId`, whose template has gone on without the exercise. */
  const addWorkout = async (userId: string) => {
    await addTemplate(userId);
    const workout = await startWorkout({ db, userId, templateId, deviceId: templateId });
    await db
      .update(workoutSessions)
      .set({ status: "Completed", completed: true, controllerDeviceId: null })
      .where(eq(workoutSessions.id, workout.id));
    await db.delete(templateExercises).where(eq(templateExercises.templateId, templateId));
    return workout.id;
  };

  describe.each([
    ["template", addTemplate],
    ["workout", addWorkout],
  ])("an exercise that a %s uses", (_, use) => {
    it("can only be renamed by its owner when it is another account's", async () => {
      await use(them);
      const [before] = await stored();
      for (const data of [
        { muscleGroup: "chest" as const },
        { equipment: null },
        { name: "Low row", equipment: "Barbell" },
      ]) {
        expect(await refusal(exercise(me).update({ id: exerciseId, data }))).toBe(
          "CONFLICT EXERCISE_IN_USE"
        );
        expect(await stored()).toEqual([before]);
      }
      // The form sends every field, also those that stay the same.
      const { muscleGroup, equipment } = { muscleGroup: "back" as const, equipment: "Cable" };
      await exercise(me).update({
        id: exerciseId,
        data: { name: "Low row", muscleGroup, equipment },
      });
      expect(await stored()).toEqual([{ ...before, name: "Low row" }]);
    });

    it("can be changed by its owner when it is their own", async () => {
      await use(me);
      await exercise(me).update({ id: exerciseId, data: { muscleGroup: "chest" } });
      expect(await stored()).toMatchObject([{ muscleGroup: "chest" }]);
    });

    it("cannot be deleted, whoever uses it", async () => {
      for (const userId of [me, them]) {
        await use(userId);
        expect(await refusal(exercise(me).delete({ id: exerciseId }))).toBe(
          "CONFLICT EXERCISE_IN_USE"
        );
        await db.delete(workoutSessions).where(eq(workoutSessions.userId, userId));
        await db.delete(workoutTemplates).where(eq(workoutTemplates.id, templateId));
      }
      expect(await exercise(me).delete({ id: exerciseId })).toEqual({ success: true });
      expect(await stored()).toEqual([]);
    });
  });

  it("refuses to delete an exercise that a workout uses, and keeps the sets", async () => {
    const sessionId = await addWorkout(me);
    const read = () =>
      sessionRouter.createCaller(createTestContext({ db, userId: me })).getById({ sessionId });
    const before = await read();
    expect(before.occurrences[0].sets).toHaveLength(1);
    expect(await refusal(exercise(me).delete({ id: exerciseId }))).toBe(
      "CONFLICT EXERCISE_IN_USE"
    );
    // A rename does not reach a workout either: it keeps the name it started with.
    await exercise(me).update({ id: exerciseId, data: { name: "Low row" } });
    expect(await read()).toEqual(before);
  });

  describe("reading exercises", () => {
    const rows = {
      library: { userId: null, isCustom: false },
      libraryUnmarked: { userId: null, isCustom: null },
      ownerless: { userId: null, isCustom: true },
      ownedUnmarked: { userId: them, isCustom: false },
      mine: { userId: me, isCustom: true },
      theirs: { userId: them, isCustom: true },
    };
    type Row = keyof typeof rows;
    const all = Object.keys(rows) as Row[];
    const id = (row: Row) => `60000000-0000-4000-8000-00000000001${all.indexOf(row)}`;
    const ids = all.map(id);
    const remove = () => db.delete(exercises).where(inArray(exercises.id, ids));

    beforeEach(async () => {
      await remove();
      await db.insert(exercises).values(
        all.map((row) => ({
          ...rows[row],
          id: id(row),
          name: `Reads fixture ${row}`,
          muscleGroup: row === "library" || row === "theirs" ? ("legs" as const) : ("core" as const),
        }))
      );
    });
    afterAll(remove);

    const filters: { input: Parameters<ReturnType<typeof exercise>["getAll"]>[0]; signedOut: Row[]; signedIn: Row[] }[] = [
      { input: {}, signedOut: ["library", "libraryUnmarked"], signedIn: all },
      { input: { isCustom: true }, signedOut: [], signedIn: ["ownerless", "mine", "theirs"] },
      { input: { isCustom: false }, signedOut: ["library"], signedIn: ["library", "ownedUnmarked"] },
      { input: { search: "reads FIXTURE" }, signedOut: ["library", "libraryUnmarked"], signedIn: all },
      { input: { muscleGroup: "legs" }, signedOut: ["library"], signedIn: ["library", "theirs"] },
      {
        input: { search: "fixture", muscleGroup: "legs", isCustom: true },
        signedOut: [],
        signedIn: ["theirs"],
      },
    ];
    const fixtures = (found: { id: string }[]) =>
      found.map((row) => row.id).filter((found) => ids.includes(found)).sort();

    it.each(filters)("answers a signed-out caller from the library only: $input", async ({ input, signedOut }) => {
      const found = await exerciseRouter.createCaller(createUnauthenticatedTestContext(db)).getAll(input);
      expect(found.filter((row) => row.isCustom || row.userId)).toEqual([]);
      expect(fixtures(found)).toEqual(signedOut.map(id).sort());
    });

    it.each(filters)("answers a signed-in caller from everyone's exercises: $input", async ({ input, signedIn }) => {
      expect(fixtures(await exercise(me).getAll(input))).toEqual(signedIn.map(id).sort());
    });

    it("has no other way to read exercises", () => {
      const names = Object.keys(exerciseRouter._def.procedures);
      expect(names).toContain("getAll");
      for (const removed of ["search", "getById", "getByMuscleGroup", "getCustom"]) {
        expect(names).not.toContain(removed);
      }
    });
  });

  it("returns only the workouts of the last seven days when asked for a week", async () => {
    await db.insert(workoutTemplates).values({ id: templateId, userId: me, name: "Pull", dayNumber: 1 });
    const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    await db.insert(workoutSessions).values(
      [6, 8].map((days) => ({
        userId: me,
        templateId,
        status: "Completed" as const,
        templateName: `${days} days ago`,
        templateDayNumber: 1,
        startTime: daysAgo(days),
        completed: true,
      }))
    );
    const progress = progressRouter.createCaller(createTestContext({ db, userId: me }));
    const names = async (input: { timeframe?: "week" | "all" }) =>
      (await progress.getSessionHistory(input)).map((session) => session.templateName);
    expect(await names({ timeframe: "week" })).toEqual(["6 days ago"]);
    expect(await names({ timeframe: "all" })).toEqual(await names({}));
    expect(await names({})).toEqual(["6 days ago", "8 days ago"]);
  });
});
