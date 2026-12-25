import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";

import type { Database } from "@/lib/db";
import {
  exercises,
  pushSubscriptions,
  restPeriods,
  sessionExercises,
  sessionSets,
  users,
  workoutDevices,
  workoutSessions,
  workoutTemplates,
} from "@/lib/db/schema";
import { createTestDatabase } from "@/test/db";
import { removeUsers } from "@/test/remove-users";
import { createRestDispatchRepository } from "./dispatch-db";

const ids = {
  user: "40000000-0000-4000-8000-000000000001",
  template: "40000000-0000-4000-8000-000000000002",
  exercise: "40000000-0000-4000-8000-000000000003",
  device: "40000000-0000-4000-8000-000000000004",
  session: "40000000-0000-4000-8000-000000000006",
  firstOccurrence: "40000000-0000-4000-8000-000000000007",
  secondOccurrence: "40000000-0000-4000-8000-000000000008",
};
const now = new Date("2026-07-27T12:00:00.000Z");

describe.skipIf(!process.env.TEST_DATABASE_URL)("rest alert dispatch", () => {
  let db: Database;
  let pool: ReturnType<typeof createTestDatabase>["pool"];
  let setIds: string[];

  beforeAll(() => {
    ({ db, pool } = createTestDatabase());
  });

  beforeEach(async () => {
    await removeUsers(db, [ids.user]);
    await db
      .insert(users)
      .values({ id: ids.user, email: "rest-dispatch@example.test" });
    await db.insert(workoutTemplates).values({
      id: ids.template,
      userId: ids.user,
      name: "Dispatch test",
      dayNumber: 1,
    });
    await db.insert(exercises).values({
      id: ids.exercise,
      userId: ids.user,
      name: "Row",
      muscleGroup: "back",
      isCustom: true,
    });
    await db.insert(workoutDevices).values({
      id: ids.device,
      userId: ids.user,
      deviceId: ids.device,
    });
    await db.insert(pushSubscriptions).values({
      deviceId: ids.device,
      endpoint: "https://push.example.test/rest-dispatch",
      p256dh: "key",
      auth: "auth",
      installed: true,
      readinessPassedAt: now,
    });
    await db.insert(workoutSessions).values({
      id: ids.session,
      userId: ids.user,
      templateId: ids.template,
      status: "Active",
      revision: 1,
      controllerEpoch: 1,
      controllerDeviceId: ids.device,
      templateName: "Dispatch test",
      templateDayNumber: 1,
    });
    await db.insert(sessionExercises).values(
      [ids.firstOccurrence, ids.secondOccurrence].map((id, orderIndex) => ({
        id,
        sessionId: ids.session,
        exerciseId: ids.exercise,
        exerciseName: "Row",
        orderIndex,
        setCount: 2,
        mode: "Reps" as const,
        repsMin: 8,
        repsMax: 10,
        restTimeSeconds: 60,
      }))
    );
    const rows = await db
      .insert(sessionSets)
      .values(
        [ids.firstOccurrence, ids.secondOccurrence].flatMap(
          (sessionExerciseId) =>
            [1, 2].map((setNumber) => ({
              sessionExerciseId,
              setNumber,
              mode: "Reps" as const,
              weight: "0",
              reps: 0,
            }))
        )
      )
      .returning({ id: sessionSets.id });
    setIds = rows.map((row) => row.id);
  });

  afterAll(async () => {
    if (db) await removeUsers(db, [ids.user]);
    await pool?.end();
  });

  it("sends the alert for a Current set that has pending sets before it", async () => {
    // The athlete did set 1 of the second exercise first, so its set 2 is
    // Current while the whole first exercise is still Pending.
    await db
      .update(sessionSets)
      .set({ status: "Completed", actualReps: 8, completedAt: now })
      .where(eq(sessionSets.id, setIds[2]));
    const [rest] = await db
      .insert(restPeriods)
      .values({
        sessionId: ids.session,
        completedSetId: setIds[2],
        currentSetId: setIds[3],
        dueAt: now,
        controllerEpoch: 1,
        nextExerciseName: "Row",
        nextSetNumber: 2,
        nextSetCount: 2,
        nextMode: "Reps",
        nextRepsMin: 8,
        nextRepsMax: 10,
      })
      .returning({ id: restPeriods.id, token: restPeriods.token });
    const send = vi.fn().mockResolvedValue({ status: "accepted" });

    await createRestDispatchRepository(db).withCurrentAlert(
      { restId: rest.id, token: rest.token, now },
      send
    );

    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0][0].currentSetId).toBe(setIds[3]);
  });
});
