import { eq } from "drizzle-orm";
import { Effect } from "effect";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { CONSENT_VERSION } from "@/lib/coaching";
import { templateExercises, workoutTemplates } from "@/lib/db/schema";
import { appRouter } from "@/server/api/root";
import { Db } from "@/server/effect/db";
import { createTestRuntime } from "@/server/effect/testing";
import { updateTemplate } from "@/server/templates/service";
import { createTestContext, signedInAs } from "@/test/server-context";
import { writeAsClient } from "./access";
import { untilBlockedBy } from "./testing/locks";
import {
  checkinWeekday,
  createWorld,
  START_DATE,
  type Person,
  type RelationshipName,
} from "./testing/world";

describe.skipIf(!process.env.TEST_DATABASE_URL)("a Coached programme", () => {
  const { runtime, db, pool } = process.env.TEST_DATABASE_URL
    ? createTestRuntime()
    : ({} as ReturnType<typeof createTestRuntime>);
  const world = createWorld(db, "cd000000");
  const { person, relationship, athleteIds } = world;
  const own = athleteIds.client;

  beforeEach(async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await world.seed();
    await world.seedAthletes();
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await world.clean();
    await pool.end();
  });

  const as = (name: Person) =>
    appRouter.createCaller(createTestContext({ db, userId: person[name] }));
  /** The refusal's own code, or "ok". */
  const outcome = (call: Promise<unknown>) =>
    call.then(
      () => "ok",
      (error: { code?: string; cause?: { code?: string } }) =>
        `${error.code} ${error.cause?.code}`
    );
  /** One template and its exercises, as they are stored. */
  const stored = async (id: string) => ({
    template: (await db.select().from(workoutTemplates).where(eq(workoutTemplates.id, id)))[0],
    rows: await db
      .select()
      .from(templateExercises)
      .where(eq(templateExercises.templateId, id))
      .orderBy(templateExercises.orderIndex),
  });
  const item = (exerciseId: string, orderIndex = 0) => ({
    exerciseId,
    orderIndex,
    sets: 2,
    mode: "Reps" as const,
    repsMin: 5,
    repsMax: 8,
  });
  const terms = (token: string, name: RelationshipName) => ({
    token,
    consentVersion: CONSENT_VERSION,
    startDate: START_DATE,
    checkinWeekday: checkinWeekday(name),
    locale: "pt-PT" as const,
    timeZone: "Europe/Lisbon",
  });
  const deviceId = "cd000000-0000-4000-8000-00000000dddd";

  describe("on the client's side", () => {
    const { template, session, coaching } = process.env.TEST_DATABASE_URL
      ? as("client")
      : ({} as ReturnType<typeof as>);
    const changes = (id: string) =>
      [
        ["a new name", () => template.update({ id, data: { name: "Mine now" } })],
        [
          "other exercises",
          () => template.update({ id, data: { exercises: [item(own.exerciseId)] } }),
        ],
        ["an archive", () => template.archive({ id })],
        ["a restore", () => template.restore({ id })],
      ] as const;

    it("the client cannot change a Coached template", async () => {
      const id = own.coachedTemplateId;
      const before = await stored(id);
      for (const [what, change] of changes(id)) {
        expect(await outcome(change()), what).toBe("CONFLICT TEMPLATE_COACHED");
        expect(await stored(id), what).toEqual(before);
      }
    });

    it("the client changes their own templates and those of a former coach", async () => {
      for (const id of [own.templateId, own.formerTemplateId]) {
        for (const [what, change] of changes(id)) {
          expect(await outcome(change()), what).toBe("ok");
        }
      }
      // It still says who wrote it, for when they accept that coach again.
      const { template: former } = await stored(own.formerTemplateId);
      expect(former).toMatchObject({
        name: "Mine now",
        coachRelationshipId: relationship.ended,
      });
    });

    it("says which templates are Coached, and not by whom", async () => {
      const all = await template.getAll();
      expect(all.map(({ id, coached }) => [id, coached])).toEqual([
        [own.templateId, false],
        [own.coachedTemplateId, true],
        [own.formerTemplateId, false],
      ]);
      expect(await template.getById({ id: own.coachedTemplateId })).toMatchObject({
        coached: true,
      });
      expect(await template.getByDay({ dayNumber: 3 })).toMatchObject({ coached: true });
      expect(JSON.stringify(all)).not.toContain(relationship.active);
      expect(JSON.stringify(all)).not.toContain(relationship.ended);
    });

    it("a save locks the exercises before it removes the old rows", async () => {
      const holder = await pool.connect();
      try {
        const { rows } = await holder.query("select pg_backend_pid() as pid");
        await holder.query("begin");
        await holder.query("select 1 from exercises where id = $1 for update", [
          own.exerciseId,
        ]);
        const save = outcome(
          template.update({ id: own.templateId, data: { exercises: [item(own.exerciseId)] } })
        );
        await untilBlockedBy(pool, rows[0].pid);
        // What a delete of an exercise does next. It fails if the save holds these rows.
        await holder.query(
          "select 1 from template_exercises where template_id = $1 for update nowait",
          [own.templateId]
        );
        await holder.query("commit");
        expect(await save).toBe("ok");
      } finally {
        holder.release(true);
      }
    });

    it("the client starts and copies a Coached template, and owns the copy", async () => {
      const id = own.coachedTemplateId;
      const before = await stored(id);
      const copy = await template.duplicate({ id, newName: "Mine", newDayNumber: 4 });
      expect(copy).toMatchObject({ coached: false });
      const { template: row, rows } = await stored(copy.id);
      expect(row).toMatchObject({ userId: person.client, coachRelationshipId: null });
      expect(rows).toHaveLength(before.rows.length);
      expect(await outcome(template.update({ id: copy.id, data: { name: "Changed" } }))).toBe(
        "ok"
      );
      expect(await outcome(session.start({ templateId: id, deviceId }))).toBe("ok");
      expect(await stored(id)).toEqual(before);
    });

    it("a template is theirs after the end, and Coached again after a new accept", async () => {
      const id = own.coachedTemplateId;
      const relationshipId = relationship.active;
      const rename = (name: string) => outcome(template.update({ id, data: { name } }));

      await coaching.end({ relationshipId });
      expect(await rename("After the end")).toBe("ok");
      expect(await template.getById({ id })).toMatchObject({ coached: false });

      const { token } = await as("coachActive").coach.invites.reinvite({
        relationshipId,
        startDate: START_DATE,
      });
      expect(await rename("While invited")).toBe("ok");

      await coaching.invite.accept(terms(token, "active"));
      expect(await rename("After the accept")).toBe("CONFLICT TEMPLATE_COACHED");
      expect(await template.getById({ id })).toMatchObject({
        name: "While invited",
        coached: true,
      });
    });
  });

  describe("a save that is running while its athlete accepts a coach", () => {
    /** Holds the save after it has looked for a coach, and accepts meanwhile. */
    const saveDuringAccept = async (
      name: Person,
      id: string,
      invite: RelationshipName
    ) => {
      const seen: string[] = [];
      const holder = await pool.connect();
      try {
        const { rows } = await holder.query("select pg_backend_pid() as pid");
        await holder.query("begin");
        await holder.query("select 1 from workout_templates where id = $1 for update", [id]);
        const save = outcome(
          as(name).template.update({ id, data: { name: "Saved" } })
        ).then((answer) => seen.push(`save ${answer}`));
        await untilBlockedBy(pool, rows[0].pid);
        const accept = as(name)
          .coaching.invite.accept(terms(world.token(invite), invite))
          .then(() => seen.push("accepted"));
        // Long enough for an accept that waits for nothing.
        await Promise.race([accept, new Promise((resolve) => setTimeout(resolve, 500))]);
        await holder.query("commit");
        await Promise.all([save, accept]);
      } finally {
        holder.release(true);
      }
      return seen;
    };

    it("makes the accept wait when the template would be Coached again", async () => {
      const id = athleteIds.returningClient.coachedTemplateId;
      expect(await saveDuringAccept("returningClient", id, "returning")).toEqual([
        "save ok",
        "accepted",
      ]);
      expect(await as("returningClient").template.getById({ id })).toMatchObject({
        name: "Saved",
        coached: true,
      });
    });

    // A first invite names no client, so there is no row of theirs to lock. No
    // template can point at it either, so the save still lands on their own.
    it("does not hold back a first invite, and changes only their own template", async () => {
      const id = athleteIds.solo.templateId;
      expect(await saveDuringAccept("solo", id, "open")).toEqual(["accepted", "save ok"]);
      expect((await stored(id)).template).toMatchObject({
        name: "Saved",
        coachRelationshipId: null,
      });
      expect(await as("solo").template.getById({ id })).toMatchObject({ coached: false });
      expect(await outcome(as("solo").template.update({ id, data: { name: "Again" } }))).toBe(
        "ok"
      );
    });

    it("refuses what that coach wrote before the save reached it", async () => {
      const id = "cd000000-0000-4000-8000-00000000aaaa";
      const answer = await runtime.runPromise(
        Db.use((service) =>
          service.transaction(
            writeAsClient(signedInAs(person.solo), (me) =>
              Effect.gen(function* () {
                expect(me.membership).toBeNull();
                yield* Effect.promise(async () => {
                  await as("solo").coaching.invite.accept(terms(world.token("open"), "open"));
                  await db.insert(workoutTemplates).values({
                    id,
                    userId: person.solo,
                    name: "Coached",
                    dayNumber: 1,
                    coachRelationshipId: relationship.open,
                  });
                });
                return yield* updateTemplate(me, { id, data: { name: "Saved" } });
              })
            )
          )
        ).pipe(Effect.catchTag("TemplateError", ({ code }) => Effect.succeed(code)))
      );
      expect(answer).toBe("TEMPLATE_COACHED");
      expect((await stored(id)).template).toMatchObject({ name: "Coached" });
    });
  });
});
