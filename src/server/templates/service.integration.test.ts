import { sql } from "drizzle-orm";
import { Data, Effect } from "effect";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { exercises, templateExercises, users, workoutTemplates } from "@/lib/db/schema";
import { writeAsClient } from "@/server/coaching/access";
import { Db, Tx } from "@/server/effect/db";
import { createTestRuntime } from "@/server/effect/testing";
import { removeUsers } from "@/test/remove-users";
import { signedInAs } from "@/test/server-context";
import { getTemplate, listTemplates } from "./queries";
import { archiveTemplate, createTemplate, TemplateError, updateTemplate } from "./service";

const userId = "b0000000-0000-4000-8000-000000000001";
const exerciseId = "b0000000-0000-4000-8000-000000000002";
const push = { userId, id: "b0000000-0000-4000-8000-000000000003" };
const pull = { userId, id: "b0000000-0000-4000-8000-000000000004" };
const missing = "b0000000-0000-4000-8000-000000000099";

class Refused extends Data.TaggedError("Refused") {}

describe.skipIf(!process.env.TEST_DATABASE_URL)("template service", () => {
  const { runtime, db, pool } = process.env.TEST_DATABASE_URL
    ? createTestRuntime()
    : ({} as ReturnType<typeof createTestRuntime>);

  const clean = () => removeUsers(db, [userId]);
  beforeEach(async () => {
    await clean();
    await db.insert(users).values({ id: userId, email: "template-service@example.test" });
    await db
      .insert(exercises)
      .values({ id: exerciseId, userId, name: "Row", muscleGroup: "back", isCustom: true });
    await db.insert(workoutTemplates).values([
      { ...push, name: "Push", dayNumber: 2 },
      { ...pull, name: "Pull", dayNumber: 1 },
    ]);
    await db.insert(templateExercises).values(
      [push, pull].map(({ id }) => ({
        templateId: id,
        exerciseId,
        orderIndex: 0,
        sets: 3,
        repsMin: 8,
        repsMax: 10,
      }))
    );
  });
  afterAll(async () => {
    await clean();
    await pool.end();
  });

  it("undoes a save when a later step of its transaction fails", async () => {
    const before = await getTemplate(db, push);
    const outcome = await runtime.runPromise(
      Db.use((db) =>
        db.transaction(
          Effect.gen(function* () {
            yield* writeAsClient(signedInAs(userId), (me) =>
              updateTemplate(me, { id: push.id, updatedAt: undefined, data: { name: "Half", exercises: [] } })
            );
            const tx = yield* Tx;
            const inside = yield* tx.run((q) => getTemplate(q, push));
            expect(inside).toMatchObject({ name: "Half", template_exercises: [] });
            return yield* new Refused();
          })
        )
      ).pipe(Effect.catchTag("Refused", () => Effect.succeed("refused")))
    );
    expect(outcome).toBe("refused");
    expect(before?.template_exercises).toHaveLength(1);
    expect(await getTemplate(db, push)).toEqual(before);
  });

  it("undoes a save when the next write does not find its template", async () => {
    const before = await getTemplate(db, push);
    const both = Effect.andThen(
      writeAsClient(signedInAs(userId), (me) => updateTemplate(me, { id: push.id, updatedAt: undefined, data: { name: "Half" } })),
      writeAsClient(signedInAs(userId), (me) => archiveTemplate(me, { id: missing, updatedAt: undefined }))
    );
    // `catchTag` compiles only while the type still names the refusal.
    const refusal = await runtime.runPromise(
      Db.use((db) => db.transaction(both)).pipe(
        Effect.catchTag("TemplateError", (error) => Effect.succeed(error))
      )
    );
    expect(refusal).toBeInstanceOf(TemplateError);
    expect(refusal).toMatchObject({ code: "TEMPLATE_NOT_FOUND", status: "NOT_FOUND" });
    expect(await getTemplate(db, push)).toEqual(before);
  });

  // A save that deletes before it locks the template misses the rows of a save
  // that has not committed yet, and both lists stay.
  it("keeps only the last list when two saves overlap", async () => {
    const item = { exerciseId, orderIndex: 0, sets: 3, restTimeSeconds: 60 };
    const first = writeAsClient(signedInAs(userId), (me) =>
      updateTemplate(me, {
        id: push.id,
        updatedAt: undefined,
        data: { name: "First", exercises: [{ ...item, mode: "Reps", repsMin: 5, repsMax: 5 }] },
      })
    );
    const second = writeAsClient(signedInAs(userId), (me) =>
      updateTemplate(me, {
        id: push.id,
        updatedAt: undefined,
        data: { name: "Second", exercises: [{ ...item, mode: "Duration", targetSeconds: 45 }] },
      })
    );
    let secondSave: Promise<unknown> | undefined;
    await runtime.runPromise(
      Db.use((service) =>
        service.transaction(
          Effect.gen(function* () {
            yield* first;
            const tx = yield* Tx;
            const { rows } = yield* tx.run((q) =>
              q.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`)
            );
            secondSave = runtime.runPromise(Db.use((other) => other.transaction(second)));
            // Commit the first save only once the second waits for it.
            yield* Effect.promise(() =>
              expect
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
                .toBe(1)
            );
          })
        )
      )
    );
    await secondSave;
    expect(await getTemplate(db, push)).toMatchObject({
      name: "Second",
      template_exercises: [{ mode: "Duration", targetSeconds: 45 }],
    });
  }, 20_000);

  it("reads the same inside and outside a transaction", async () => {
    const list = (q: Parameters<typeof listTemplates>[0]) =>
      listTemplates(q, { userId, includeArchived: false });
    const outside = await runtime.runPromise(Db.use((db) => db.run(list)));
    const inside = await runtime.runPromise(
      Db.use((db) => db.transaction(Tx.use((tx) => tx.run(list))))
    );
    expect(outside).toMatchObject([
      { id: pull.id, template_exercises: [{ templateId: pull.id }] },
      { id: push.id, template_exercises: [{ templateId: push.id }] },
    ]);
    expect(inside).toEqual(outside);
  });

  it("does not compile a write outside a transaction", () => {
    const write = writeAsClient(signedInAs(userId), (me) => createTemplate(me, { name: "Legs", dayNumber: 3 }));
    // @ts-expect-error `Tx` exists only inside a transaction.
    const refusedByTheCompiler = () => runtime.runPromise(write);
    expect(refusedByTheCompiler).toBeTypeOf("function");
  });
});
