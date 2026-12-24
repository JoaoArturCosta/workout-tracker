import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";

import type { Database } from "@/lib/db";
import { exercises, users, workoutSessions, workoutTemplates } from "@/lib/db/schema";
import { removeUsers } from "@/test/remove-users";
import { createTestContext } from "@/test/server-context";
import { createTestDatabase } from "@/test/db";
import { exerciseRouter } from "./exercise";
import { progressRouter } from "./progress";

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
