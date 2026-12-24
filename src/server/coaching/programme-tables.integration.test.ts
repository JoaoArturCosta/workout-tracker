import { eq, inArray, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import {
  coachingRelationships,
  coachProfiles,
  exercises,
  sessionExercises,
  sessionSets,
  templateExercises,
  users,
  workoutSessions,
  workoutTemplates,
} from "@/lib/db/schema";
import { readPostgresError } from "@/server/effect/postgres-error";
import { createTestDatabase } from "@/test/db";
import { createWorld, type RelationshipName } from "./testing/world";

describe.skipIf(!process.env.TEST_DATABASE_URL)("the tables of a programme", () => {
  const { db, pool } = process.env.TEST_DATABASE_URL
    ? createTestDatabase()
    : ({} as ReturnType<typeof createTestDatabase>);
  const world = createWorld(db, "c8000000");
  const { person, relationship, athleteIds } = world;
  const templateId = "c8000000-0000-4000-8000-00000000aaaa";

  beforeEach(async () => {
    await world.seed();
    await world.seedAthletes();
  });
  afterAll(async () => {
    await world.clean();
    await pool.end();
  });

  /** The name of the constraint that refused the statement. */
  const refusedBy = (statement: PromiseLike<unknown>) =>
    Promise.resolve(statement).then(
      () => "accepted",
      (error: unknown) => readPostgresError(error)?.constraint ?? error
    );
  const addFor = (coachRelationshipId: string | null) =>
    db.insert(workoutTemplates).values({
      id: templateId,
      userId: person.client,
      name: "Push",
      dayNumber: 1,
      coachRelationshipId,
    });
  const use = (exerciseId: string) =>
    db.insert(templateExercises).values({
      templateId,
      exerciseId,
      orderIndex: 0,
      sets: 1,
      repsMin: 5,
      repsMax: 8,
    });

  it.each<RelationshipName>(["sibling", "other", "open", "former"])(
    "a template cannot point at another client's relationship: %s",
    async (name) => {
      expect(await refusedBy(addFor(relationship[name]))).toBe(
        "workout_templates_coached_client_fk"
      );
    }
  );

  it.each<RelationshipName>(["active", "ended", "invited"])(
    "a template can point at the client's own relationship: %s",
    async (name) => {
      expect(await refusedBy(addFor(relationship[name]))).toBe("accepted");
    }
  );

  it("keeps a relationship that a template points at", async () => {
    await addFor(relationship.active);
    const row = eq(coachingRelationships.id, relationship.active);
    expect(await refusedBy(db.delete(coachingRelationships).where(row))).toBe(
      "workout_templates_coached_client_fk"
    );
  });

  it("keeps an exercise that a template or a workout uses", async () => {
    const { exerciseId, templateId: own } = athleteIds.client;
    const remove = () => refusedBy(db.delete(exercises).where(eq(exercises.id, exerciseId)));
    // Whichever of the two Postgres checks first.
    expect(await remove()).toMatch(/_exercises_exercise_id_exercises_id_fk$/);
    await db.delete(templateExercises).where(eq(templateExercises.exerciseId, exerciseId));
    expect(await remove()).toBe("session_exercises_exercise_id_exercises_id_fk");
    await db.delete(workoutSessions).where(eq(workoutSessions.templateId, own));
    expect(await remove()).toBe("accepted");
  });

  describe("when an account is deleted", () => {
    const left = async (exerciseIds: string[]) =>
      db
        .select({ id: exercises.id, userId: exercises.userId })
        .from(exercises)
        .where(inArray(exercises.id, exerciseIds));
    const countOf = async (userId: string) => {
      const { rows } = await db.execute<Record<string, number>>(sql`select
        (select count(*)::int from ${workoutTemplates} where user_id = ${userId}) as templates,
        (select count(*)::int from ${workoutSessions} where user_id = ${userId}) as workouts,
        (select count(*)::int from ${coachingRelationships} where client_id = ${userId}) as relationships,
        (select count(*)::int from ${sessionSets} s join ${sessionExercises} e
          on e.id = s.session_exercise_id join ${workoutSessions} w on w.id = e.session_id
          where w.user_id = ${userId}) as sets`);
      return rows[0];
    };

    it("a client's templates go, with those of their coaches", async () => {
      await addFor(relationship.active);
      await use(athleteIds.coachActive.exerciseId);
      const own = athleteIds.client.exerciseId;
      expect(await countOf(person.client)).toEqual({
        templates: 4,
        workouts: 3,
        relationships: 3,
        sets: 2,
      });
      expect(await refusedBy(db.delete(users).where(eq(users.id, person.client)))).toBe(
        "accepted"
      );
      expect(await countOf(person.client)).toEqual({
        templates: 0,
        workouts: 0,
        relationships: 0,
        sets: 0,
      });
      // Their exercise stays, without an owner. Deleting accounts is Phase 6.
      expect(await left([own])).toEqual([{ id: own, userId: null }]);
    });

    it("a coach's templates and exercises stay with the client", async () => {
      const { exerciseId } = athleteIds.coachActive;
      await addFor(relationship.active);
      await use(exerciseId);
      await db
        .update(sessionExercises)
        .set({ exerciseId })
        .where(eq(sessionExercises.exerciseId, athleteIds.client.exerciseId));
      const before = await countOf(person.client);

      // Nothing goes by itself: each step has to be taken, in this order.
      const remove = () => refusedBy(db.delete(users).where(eq(users.id, person.coachActive)));
      expect(await remove()).toBe("coach_profiles_user_id_users_id_fk");
      const own = eq(coachingRelationships.coachId, person.coachActive);
      const end = () => refusedBy(db.delete(coachingRelationships).where(own));
      expect(await end()).toBe("workout_templates_coached_client_fk");
      await db
        .update(workoutTemplates)
        .set({ coachRelationshipId: null })
        .where(
          inArray(
            workoutTemplates.coachRelationshipId,
            db.select({ id: coachingRelationships.id }).from(coachingRelationships).where(own)
          )
        );
      expect(await end()).toBe("accepted");
      await db.delete(coachProfiles).where(eq(coachProfiles.userId, person.coachActive));
      expect(await remove()).toBe("accepted");

      expect(await countOf(person.client)).toEqual({ ...before, relationships: 2 });
      expect(await left([exerciseId])).toEqual([{ id: exerciseId, userId: null }]);
    });
  });
});
