import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";

import type { Database } from "@/lib/db";
import {
  exercises,
  restPeriods,
  sessionExercises,
  sessionSets,
  templateExercises,
  users,
  workoutDevices,
  workoutSessions,
  workoutTemplates,
} from "@/lib/db/schema";
import { sessionRouter } from "@/server/api/routers/session";
import { templateRouter } from "@/server/api/routers/template";
import { untilBlockedBy } from "@/server/coaching/testing/locks";
import { createTestDatabase } from "@/test/db";
import { removeUsers } from "@/test/remove-users";
import { createTestContext } from "@/test/server-context";
import { startWorkout } from "./start-workout";

const ids = {
  user: "50000000-0000-4000-8000-000000000001",
  template: "50000000-0000-4000-8000-000000000002",
  templateExercise: "50000000-0000-4000-8000-000000000003",
  exercise: "50000000-0000-4000-8000-000000000004",
  oldDevice: "50000000-0000-4000-8000-000000000005",
  oldSession: "50000000-0000-4000-8000-000000000006",
  oldOccurrence: "50000000-0000-4000-8000-000000000007",
  completedSet: "50000000-0000-4000-8000-000000000008",
  pendingSet: "50000000-0000-4000-8000-000000000009",
};

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  "start workout replacement",
  () => {
    let db: Database;
    let pool: ReturnType<typeof createTestDatabase>["pool"];

    beforeAll(() => {
      const testDatabase = createTestDatabase();
      db = testDatabase.db;
      pool = testDatabase.pool;
    });

    beforeEach(async () => {
      await removeUsers(db, [ids.user]);
      await db.insert(users).values({
        id: ids.user,
        email: "start-replacement@example.test",
      });
      await db.insert(workoutTemplates).values({
        id: ids.template,
        userId: ids.user,
        name: "Replacement test",
        dayNumber: 1,
      });
      await db.insert(exercises).values({
        id: ids.exercise,
        userId: ids.user,
        name: "Row",
        muscleGroup: "back",
        isCustom: true,
      });
      await db.insert(templateExercises).values({
        id: ids.templateExercise,
        templateId: ids.template,
        exerciseId: ids.exercise,
        orderIndex: 0,
        sets: 2,
        mode: "Reps",
        repsMin: 8,
        repsMax: 10,
        restTimeSeconds: 60,
      });
      await db.insert(workoutDevices).values({
        id: ids.oldDevice,
        userId: ids.user,
        deviceId: ids.oldDevice,
      });
      await db.insert(workoutSessions).values({
        id: ids.oldSession,
        userId: ids.user,
        templateId: ids.template,
        status: "Active",
        revision: 7,
        controllerEpoch: 2,
        controllerDeviceId: ids.oldDevice,
        templateName: "Replacement test",
        templateDayNumber: 1,
        startTime: new Date("2026-08-11T09:15:00.000Z"),
        completed: false,
      });
      await db.insert(sessionExercises).values({
        id: ids.oldOccurrence,
        sessionId: ids.oldSession,
        templateExerciseId: ids.templateExercise,
        exerciseId: ids.exercise,
        exerciseName: "Row",
        orderIndex: 0,
        setCount: 2,
        mode: "Reps",
        repsMin: 8,
        repsMax: 10,
        restTimeSeconds: 60,
      });
      await db.insert(sessionSets).values([
        {
          id: ids.completedSet,
          sessionExerciseId: ids.oldOccurrence,
          setNumber: 1,
          status: "Completed",
          mode: "Reps",
          weight: "10",
          reps: 8,
          externalLoadKg: 10,
          actualReps: 8,
          completedAt: new Date("2026-08-11T09:30:00.000Z"),
          completed: true,
        },
        {
          id: ids.pendingSet,
          sessionExerciseId: ids.oldOccurrence,
          setNumber: 2,
          status: "Pending",
          mode: "Reps",
          weight: "0",
          reps: 0,
          externalLoadKg: 0,
          completed: false,
        },
      ]);
      await db.insert(restPeriods).values({
        sessionId: ids.oldSession,
        completedSetId: ids.completedSet,
        currentSetId: ids.pendingSet,
        status: "Scheduled",
        dueAt: new Date("2026-08-11T09:32:00.000Z"),
        controllerEpoch: 2,
      });
    });

    afterAll(async () => {
      if (db) await removeUsers(db, [ids.user]);
      await pool?.end();
    });

    it("ends the unfinished old workout as Partial, cancels its rest, and starts the new one", async () => {
      const now = new Date("2026-08-11T10:30:00.000Z");
      const replacement = await startWorkout({
        db,
        userId: ids.user,
        templateId: ids.template,
        deviceId: "50000000-0000-4000-8000-000000000010",
        now,
      });

      expect(replacement.status).toBe("Active");
      expect(replacement.id).not.toBe(ids.oldSession);

      const [oldSession] = await db
        .select({
          status: workoutSessions.status,
          completed: workoutSessions.completed,
          endTime: workoutSessions.endTime,
          durationMinutes: workoutSessions.durationMinutes,
          revision: workoutSessions.revision,
          controllerEpoch: workoutSessions.controllerEpoch,
        })
        .from(workoutSessions)
        .where(eq(workoutSessions.id, ids.oldSession));
      expect(oldSession).toEqual({
        status: "Partial",
        completed: false,
        endTime: now,
        durationMinutes: 75,
        revision: 8,
        controllerEpoch: 3,
      });

      const [pendingSet] = await db
        .select({ status: sessionSets.status })
        .from(sessionSets)
        .where(eq(sessionSets.id, ids.pendingSet));
      expect(pendingSet.status).toBe("Skipped");

      const [rest] = await db
        .select({ status: restPeriods.status, cancelledAt: restPeriods.cancelledAt })
        .from(restPeriods)
        .where(
          and(
            eq(restPeriods.sessionId, ids.oldSession),
            eq(restPeriods.currentSetId, ids.pendingSet)
          )
        );
      expect(rest.status).toBe("Cancelled");
      expect(rest.cancelledAt).toEqual(now);

      const activeSessions = await db
        .select({ id: workoutSessions.id })
        .from(workoutSessions)
        .where(
          and(
            eq(workoutSessions.userId, ids.user),
            eq(workoutSessions.status, "Active")
          )
        );
      expect(activeSessions).toEqual([{ id: replacement.id }]);
    });

    const start = (now?: Date) =>
      startWorkout({
        db,
        userId: ids.user,
        templateId: ids.template,
        deviceId: ids.oldDevice,
        now,
      });
    const second = "50000000-0000-4000-8000-000000000013";
    const item = (exerciseId: string, orderIndex: number, sets = 2) => ({
      exerciseId,
      orderIndex,
      sets,
      mode: "Reps" as const,
      repsMin: 8,
      repsMax: 10,
    });
    const addSecondExercise = () =>
      db.insert(exercises).values({
        id: second,
        userId: ids.user,
        name: "Press",
        muscleGroup: "chest",
        isCustom: true,
      });
    const save = (rows: ReturnType<typeof item>[]) =>
      templateRouter
        .createCaller(createTestContext({ db, userId: ids.user }))
        .update({ id: ids.template, data: { exercises: rows } });

    it("starts a template whose exercises share a position", async () => {
      await addSecondExercise();
      await db.insert(templateExercises).values({
        ...item(second, 0),
        // Sorts before the other one, whose position is 0 too.
        id: "50000000-0000-4000-8000-000000000000",
        templateId: ids.template,
      });
      const { occurrences } = await start();
      expect(occurrences.map((one) => [one.exerciseId, one.orderIndex])).toEqual([
        [second, 0],
        [ids.exercise, 1],
      ]);
    });

    it("waits for a save that is not committed, and starts what it saved", async () => {
      await addSecondExercise();
      const holder = await pool.connect();
      try {
        const { rows } = await holder.query("select pg_backend_pid() as pid");
        await holder.query("begin");
        // What a save does: it locks the template and replaces its exercises.
        await holder.query(
          "select 1 from workout_templates where id = $1 for no key update",
          [ids.template]
        );
        await holder.query("delete from template_exercises where template_id = $1", [
          ids.template,
        ]);
        await holder.query(
          `insert into template_exercises (template_id, exercise_id, order_index, sets, reps_min, reps_max)
           values ($1, $2, 0, 5, 3, 4)`,
          [ids.template, second]
        );
        const started = start();
        started.catch(() => {});
        await untilBlockedBy(pool, rows[0].pid);
        await holder.query("commit");
        const { occurrences } = await started;
        expect(occurrences).toMatchObject([{ exerciseId: second, setCount: 5, repsMin: 3 }]);
      } finally {
        holder.release(true);
      }
    });

    it("keeps the sets of a workout in progress when its template is saved", async () => {
      const running = await start(new Date("2026-08-11T10:30:00.000Z"));
      await addSecondExercise();
      await save([item(second, 0, 1), item(ids.exercise, 1, 4)]);

      const caller = sessionRouter.createCaller(createTestContext({ db, userId: ids.user }));
      const current = await caller.getById({ sessionId: running.id });
      expect(current.occurrences.map((one) => [one.exerciseId, one.sets.length])).toEqual([
        [ids.exercise, 2],
      ]);
      expect({ ...current.occurrences[0], templateExerciseId: null }).toEqual({
        ...running.occurrences[0],
        templateExerciseId: null,
      });

      const next = await start(new Date("2026-08-11T11:30:00.000Z"));
      expect(next.occurrences.map((one) => [one.exerciseId, one.sets.length])).toEqual([
        [second, 1],
        [ids.exercise, 4],
      ]);
    });

    it("lets one of two starts at the same moment win and tells the other", async () => {
      await db.delete(workoutSessions).where(eq(workoutSessions.userId, ids.user));
      // One template each, so the starts meet only at the Active workout.
      const starts = [
        { templateId: ids.template, deviceId: ids.oldDevice },
        {
          templateId: "50000000-0000-4000-8000-000000000011",
          deviceId: "50000000-0000-4000-8000-000000000012",
        },
      ];
      await db.insert(workoutTemplates).values({
        id: starts[1].templateId,
        userId: ids.user,
        name: "Second template",
        dayNumber: 2,
      });
      await db.insert(templateExercises).values({
        templateId: starts[1].templateId,
        exerciseId: ids.exercise,
        orderIndex: 0,
        sets: 1,
        mode: "Reps",
        repsMin: 8,
        repsMax: 10,
      });
      await db
        .insert(workoutDevices)
        .values({ userId: ids.user, deviceId: starts[1].deviceId });

      // Hold both device rows until each start has passed its check for an
      // Active workout and waits here. Without this, one start can finish first
      // and the other then rightly replaces its workout.
      const caller = sessionRouter.createCaller(
        createTestContext({ db, userId: ids.user })
      );
      const gate = await pool.connect();
      let results: PromiseSettledResult<unknown>[];
      try {
        await gate.query("begin");
        await gate.query(
          "select id from workout_devices where user_id = $1 for update",
          [ids.user]
        );
        const { rows } = await gate.query("select pg_backend_pid() as pid");
        const running = Promise.allSettled(
          starts.map((start) => caller.start(start))
        );
        await expect
          .poll(
            async () => {
              const waiting = await db.execute<{ count: number }>(
                sql`select count(*)::int as count from pg_stat_activity
                    where ${rows[0].pid} = any(pg_blocking_pids(pid))`
              );
              return waiting.rows[0].count;
            },
            { timeout: 10_000, interval: 20 }
          )
          .toBe(2);
        await gate.query("rollback");
        results = await running;
      } finally {
        // Closing the connection also ends the transaction after a failure.
        gate.release(true);
      }

      expect(results.map((result) => result.status).sort()).toEqual([
        "fulfilled",
        "rejected",
      ]);
      const lost = results.find((result) => result.status === "rejected");
      expect(lost?.reason).toMatchObject({
        code: "CONFLICT",
        message: "Another workout started first; try again",
        cause: { code: "ACTIVE_WORKOUT_EXISTS" },
      });
    }, 20_000);
  }
);
