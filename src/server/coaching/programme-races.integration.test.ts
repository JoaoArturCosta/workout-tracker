import { randomUUID } from "node:crypto";

import { and, count, eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { CONSENT_VERSION } from "@/lib/coaching";
import { exercises, sessionExercises, sessionSets, workoutSessions } from "@/lib/db/schema";
import { appRouter } from "@/server/api/root";
import { createTestRuntime } from "@/server/effect/testing";
import { createTestContext } from "@/test/server-context";
import { checkinWeekday, createWorld, START_DATE, type Person } from "./testing/world";

/** Enough to catch a lost lock most times. `RACE_ROUNDS=200` is the long run. */
const ROUNDS = Number(process.env.RACE_ROUNDS ?? 20);
/** `RACE_MS=20000` is the long run. */
const MIX_MS = Number(process.env.RACE_MS ?? 1_500);

describe.skipIf(!process.env.TEST_DATABASE_URL)("programme writes at the same time", () => {
  const { db, pool } = process.env.TEST_DATABASE_URL
    ? createTestRuntime({ max: 16, connectionTimeoutMillis: 10_000 })
    : ({} as ReturnType<typeof createTestRuntime>);
  const world = createWorld(db, "ce000000");
  const { person, relationship, athleteIds } = world;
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

  it("two saves from pages of the same age leave one, and the other is told so", async () => {
    const { programme } = as("coachActive").coach;
    const one = { clientId: person.client, templateId: own.coachedTemplateId };
    // Without a coach there is no relationship to lock, so only the template orders these.
    const { template } = as("solo");
    const id = athleteIds.solo.templateId;
    const pages = [
      {
        read: () => programme.get(one),
        save: (updatedAt: string, name: string) =>
          programme.update({ ...one, updatedAt, data: { name } }),
      },
      {
        read: () => template.getById({ id }),
        save: (updatedAt: string, name: string) =>
          template.update({ id, updatedAt, data: { name } }),
      },
    ];
    for (const { read, save } of pages) {
      const { seen, note } = tally();
      for (let round = 0; round < ROUNDS; round++) {
        const updatedAt = (await read()).updatedAt.toISOString();
        const names = [`A ${round}`, `B ${round}`];
        const saved = await Promise.all(names.map((name) => note("save", save(updatedAt, name))));
        expect((await read()).name).toBe(names[saved.findIndex(Boolean)]);
      }
      expect(seen).toEqual({ "save: ok": ROUNDS, "save: CONFLICT TEMPLATE_CHANGED": ROUNDS });
    }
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

  it("everything at once never deadlocks, and loses no set", async () => {
    const client = as("client");
    const coach = as("coachActive");
    const clientId = person.client;
    const relationshipId = relationship.active;
    const { seen, note } = tally();
    const theirs = [1, 2, 3].map((n) => `ce000000-0000-4000-8000-00000000ccc${n}`);
    const add = (id: string) =>
      db.insert(exercises).values({
        id,
        userId: person.coachActive,
        name: "Theirs",
        muscleGroup: "back",
        isCustom: true,
      });
    await Promise.all(theirs.map(add));

    const until = Date.now() + MIX_MS;
    const loop = async (step: () => Promise<unknown>, pause = 0) => {
      while (Date.now() < until) {
        await step();
        await new Promise((resolve) => setTimeout(resolve, pause));
      }
    };
    const pick = <T,>(all: T[]) => all[Math.floor(Math.random() * all.length)];
    const templates = [own.templateId, own.coachedTemplateId];
    const mix = () =>
      [own.exerciseId, second, ...theirs]
        .sort(() => Math.random() - 0.5)
        .slice(0, 1 + Math.floor(Math.random() * 4))
        .map(item);
    const command = async (type: "CompleteSet" | "End") => {
      const workout = await client.session.getCurrent();
      const set = workout?.occurrences
        .flatMap(({ sets }) => sets)
        .find(({ status }) => status === "Pending");
      if (!workout || !set) return;
      await note(
        type,
        client.session.command({
          operationId: randomUUID(),
          sessionId: workout.id,
          deviceId,
          controllerEpoch: workout.controllerEpoch,
          expectedRevision: workout.revision,
          command:
            type === "End"
              ? { type }
              : {
                  type,
                  sessionSetId: set.id,
                  result: {
                    mode: "Reps",
                    externalLoadKg: 5,
                    actualReps: 5,
                    actualSeconds: null,
                    rpe: null,
                  },
                },
        })
      );
    };
    const coachSave = () =>
      note(
        "coach save",
        coach.coach.programme
          .get({ clientId, templateId: own.coachedTemplateId })
          .then(({ id, updatedAt }) =>
            coach.coach.programme.update({
              clientId,
              templateId: id,
              updatedAt: updatedAt.toISOString(),
              data: { exercises: mix() },
            })
          )
      );
    const clientSave = () =>
      note(
        "client save",
        client.template.update({ id: pick(templates), data: { exercises: mix() } })
      );
    await Promise.all([
      loop(coachSave),
      loop(coachSave),
      loop(clientSave),
      loop(clientSave),
      loop(
        () => note("start", client.session.start({ templateId: pick(templates), deviceId })),
        40
      ),
      loop(() => command("CompleteSet")),
      loop(() => command("End"), 150),
      loop(
        () =>
          note(
            "copy",
            client.template.duplicate({ id: pick(templates), newName: "Copy", newDayNumber: 1 })
          ),
        50
      ),
      loop(() =>
        note("change", coach.exercise.update({ id: pick(theirs), data: { equipment: "Bar" } }))
      ),
      loop(async () => {
        const id = pick(theirs);
        if (await note("delete", coach.exercise.delete({ id }))) await add(id);
      }),
      loop(async () => {
        await note("end", client.coaching.end({ relationshipId }));
        const again = await note(
          "invite",
          coach.coach.invites.reinvite({ relationshipId, startDate: START_DATE })
        );
        if (!again) return;
        await note(
          "accept",
          client.coaching.invite.accept({
            token: again.token,
            consentVersion: CONSENT_VERSION,
            startDate: START_DATE,
            checkinWeekday: checkinWeekday("active"),
            locale: "pt-PT",
            timeZone: "Europe/Lisbon",
          })
        );
      }, 60),
    ]);

    if (process.env.RACE_MS) console.log(seen);
    // Whatever else happens to a call, it is a refusal that has a name.
    expect(Object.keys(seen).filter((line) => !/: (ok|[A-Z_]+ [A-Z_]+)$/.test(line))).toEqual([]);
    for (const what of ["coach save", "client save", "start", "CompleteSet", "accept"]) {
      expect(seen[`${what}: ok`], what).toBeGreaterThan(0);
    }
    const [kept] = await db
      .select({ sets: count() })
      .from(sessionSets)
      .innerJoin(sessionExercises, eq(sessionExercises.id, sessionSets.sessionExerciseId))
      .innerJoin(workoutSessions, eq(workoutSessions.id, sessionExercises.sessionId))
      .where(and(eq(workoutSessions.userId, person.client), eq(sessionSets.externalLoadKg, 5)));
    expect(kept.sets).toBe(seen["CompleteSet: ok"]);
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
