import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";

import type { Database } from "@/lib/db";
import {
  exercises,
  sessionExercises,
  sessionSets,
  users,
  workoutSessions,
  workoutTemplates,
} from "@/lib/db/schema";
import { createTestDatabase } from "@/test/db";
import { getPriorSetValues, getWorkoutSnapshot } from "./queries";

const userId = "30000000-0000-4000-8000-000000000001";
const exerciseId = "30000000-0000-4000-8000-000000000002";
const templateAId = "30000000-0000-4000-8000-000000000003";
const templateBId = "30000000-0000-4000-8000-000000000004";
const templateCId = "30000000-0000-4000-8000-000000000005";

const createSession = async ({
  db,
  id,
  templateId,
  status = "Completed",
  startTime,
  occurrenceId,
  mode = "Reps",
  setNumber = 1,
  externalLoadKg,
  actualReps = null,
  actualSeconds = null,
}: {
  db: Database;
  id: string;
  templateId: string;
  status?: "Completed" | "Partial";
  startTime: Date;
  occurrenceId: string;
  mode?: "Reps" | "Duration";
  setNumber?: number;
  externalLoadKg: number;
  actualReps?: number | null;
  actualSeconds?: number | null;
}) => {
  await db.insert(workoutSessions).values({
    id,
    userId,
    templateId,
    status,
    templateName: templateId === templateAId ? "Day A" : "Day B",
    templateDayNumber: 1,
    startTime,
    completed: status === "Completed",
  });
  await db.insert(sessionExercises).values({
    id: occurrenceId,
    sessionId: id,
    exerciseId,
    exerciseName: "Press",
    orderIndex: 0,
    setCount: setNumber,
    mode,
    repsMin: mode === "Reps" ? 1 : null,
    repsMax: mode === "Reps" ? 100 : null,
    targetSeconds: mode === "Duration" ? 60 : null,
    restTimeSeconds: 120,
  });
  await db.insert(sessionSets).values({
    sessionExerciseId: occurrenceId,
    setNumber,
    status: "Completed",
    mode,
    weight: "0",
    reps: actualReps ?? 0,
    externalLoadKg,
    actualReps,
    actualSeconds,
    completedAt: startTime,
    completed: true,
  });
};

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "workout queries",
  () => {
    let db: Database;
    let pool: ReturnType<typeof createTestDatabase>["pool"];

    beforeAll(() => {
      const testDatabase = createTestDatabase();
      db = testDatabase.db;
      pool = testDatabase.pool;
    });

    beforeEach(async () => {
      await db.delete(users).where(eq(users.id, userId));
      await db.insert(users).values({ id: userId, email: "prior-values@example.test" });
      await db.insert(workoutTemplates).values([
        { id: templateAId, userId, name: "Day A", dayNumber: 1 },
        { id: templateBId, userId, name: "Day B", dayNumber: 1 },
        { id: templateCId, userId, name: "Day C", dayNumber: 1 },
      ]);
      await db.insert(exercises).values({
        id: exerciseId,
        userId,
        name: "Press",
        muscleGroup: "chest",
        isCustom: true,
      });
    });

    afterAll(async () => {
      if (db) await db.delete(users).where(eq(users.id, userId));
      await pool?.end();
    });

    it("sends no name for a workout that has none", async () => {
      const sessionId = "30000000-0000-4000-8000-000000000030";
      await db.insert(workoutSessions).values({
        id: sessionId,
        userId,
        templateId: templateAId,
        startTime: new Date("2026-01-01T10:00:00.000Z"),
      });
      await expect(getWorkoutSnapshot({ db, userId, sessionId })).resolves.toMatchObject({
        id: sessionId,
        templateName: null,
      });
    });

    it("returns the latest matching set from the requested template only", async () => {
      await createSession({
        db,
        id: "30000000-0000-4000-8000-000000000010",
        templateId: templateAId,
        occurrenceId: "30000000-0000-4000-8000-000000000011",
        startTime: new Date("2026-01-01T10:00:00.000Z"),
        externalLoadKg: 20,
        actualReps: 8,
      });
      await createSession({
        db,
        id: "30000000-0000-4000-8000-000000000012",
        templateId: templateAId,
        occurrenceId: "30000000-0000-4000-8000-000000000013",
        startTime: new Date("2026-01-02T10:00:00.000Z"),
        externalLoadKg: 25,
        actualReps: 7,
      });
      await createSession({
        db,
        id: "30000000-0000-4000-8000-000000000014",
        templateId: templateBId,
        occurrenceId: "30000000-0000-4000-8000-000000000015",
        startTime: new Date("2026-01-03T10:00:00.000Z"),
        externalLoadKg: 99,
        actualReps: 1,
      });

      await expect(
        getPriorSetValues({
          db,
          userId,
          templateId: templateAId,
          exerciseId,
          mode: "Reps",
          setNumber: 1,
        })
      ).resolves.toEqual({
        externalLoadKg: 25,
        actualReps: 7,
        actualSeconds: null,
        rpe: null,
      });
    });

    it("does not fall back to another template or mismatched mode and set", async () => {
      await createSession({
        db,
        id: "30000000-0000-4000-8000-000000000020",
        templateId: templateBId,
        occurrenceId: "30000000-0000-4000-8000-000000000021",
        startTime: new Date("2026-02-01T10:00:00.000Z"),
        externalLoadKg: 40,
        actualReps: 10,
      });
      await createSession({
        db,
        id: "30000000-0000-4000-8000-000000000022",
        templateId: templateAId,
        occurrenceId: "30000000-0000-4000-8000-000000000023",
        startTime: new Date("2026-02-02T10:00:00.000Z"),
        mode: "Duration",
        externalLoadKg: 5,
        actualSeconds: 45,
      });

      await expect(
        getPriorSetValues({
          db,
          userId,
          templateId: templateCId,
          exerciseId,
          mode: "Reps",
          setNumber: 1,
        })
      ).resolves.toBeNull();
      await expect(
        getPriorSetValues({
          db,
          userId,
          templateId: templateAId,
          exerciseId,
          mode: "Reps",
          setNumber: 2,
        })
      ).resolves.toBeNull();
    });
  }
);
