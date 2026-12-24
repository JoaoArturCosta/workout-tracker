import { eq, inArray } from "drizzle-orm";
import { Effect } from "effect";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { CONSENT_VERSION } from "@/lib/coaching";
import { exercises, templateExercises, workoutTemplates } from "@/lib/db/schema";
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
  /** What a page that was opened now sends back with its save. */
  const version = async (id: string) =>
    (await stored(id)).template?.updatedAt.toISOString() ?? "2026-01-01T00:00:00.000Z";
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
  const theirs = athleteIds.coachActive.exerciseId;
  const CHANGED = "CONFLICT TEMPLATE_CHANGED";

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

    it("refuses the client's save from an old page, and takes one from an old build", async () => {
      const id = own.templateId;
      const { updatedAt } = await template.getById({ id });
      const page = { id, updatedAt: updatedAt.toISOString() };
      expect(await outcome(template.update({ ...page, data: { name: "Newer" } }))).toBe("ok");
      const saved = await stored(id);
      expect(await outcome(template.update({ ...page, data: { name: "Older" } }))).toBe(CHANGED);
      expect(await stored(id)).toEqual(saved);
      // An old build does not send it.
      expect(await outcome(template.update({ id, data: { name: "Old build" } }))).toBe("ok");
      expect((await stored(id)).template.name).toBe("Old build");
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

    it("a copy waits for a save that is not committed, and copies what it saved", async () => {
      const id = own.coachedTemplateId;
      const holder = await pool.connect();
      try {
        const { rows } = await holder.query("select pg_backend_pid() as pid");
        await holder.query("begin");
        // What a save does: it locks the template and replaces its exercises.
        await holder.query("select 1 from workout_templates where id = $1 for no key update", [
          id,
        ]);
        await holder.query("update template_exercises set sets = 7 where template_id = $1", [id]);
        const copied = template.duplicate({ id, newName: "Copy", newDayNumber: 4 });
        copied.catch(() => {});
        await untilBlockedBy(pool, rows[0].pid);
        await holder.query("commit");
        expect((await stored((await copied).id)).rows).toMatchObject([{ sets: 7 }]);
      } finally {
        holder.release(true);
      }
    });

    it("a copy keeps an exercise that a save and a delete remove meanwhile", async () => {
      const id = own.templateId;
      const spare = "cd000000-0000-4000-8000-00000000bbbb";
      await db
        .insert(exercises)
        .values({ id: spare, userId: person.client, name: "Spare", muscleGroup: "back", isCustom: true });
      await template.update({ id, data: { exercises: [item(spare)] } });
      const holder = await pool.connect();
      try {
        const { rows } = await holder.query("select pg_backend_pid() as pid");
        await holder.query("begin");
        // The copy has read the exercises by the time it needs this row, for its key.
        await holder.query("select 1 from users where id = $1 for update", [person.client]);
        const copied = outcome(template.duplicate({ id, newName: "Copy", newDayNumber: 4 }));
        await untilBlockedBy(pool, rows[0].pid);
        const removed = outcome(template.update({ id, data: { exercises: [] } })).then(
          async (save) => [save, await outcome(as("client").exercise.delete({ id: spare }))]
        );
        // Long enough for a save that waits for nothing.
        await Promise.race([removed, new Promise((resolve) => setTimeout(resolve, 500))]);
        await holder.query("commit");
        expect(await copied).toBe("ok");
        expect(await removed).toEqual(["ok", "CONFLICT EXERCISE_IN_USE"]);
      } finally {
        holder.release(true);
      }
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

  describe("on the coach's side", () => {
    const { programme } = process.env.TEST_DATABASE_URL
      ? as("coachActive").coach
      : ({} as ReturnType<typeof as>["coach"]);
    const clientId = person?.client;
    const data = (exerciseId = own?.exerciseId, name = "By the coach") => ({
      name,
      dayNumber: 5,
      exercises: [item(exerciseId)],
    });
    const writes = (templateId: string) =>
      [
        [
          "update",
          async (updatedAt?: string) =>
            programme.update({
              clientId,
              templateId,
              updatedAt: updatedAt ?? (await version(templateId)),
              data: data(),
            }),
        ],
        [
          "archive",
          async (updatedAt?: string) =>
            programme.archive({
              clientId,
              templateId,
              updatedAt: updatedAt ?? (await version(templateId)),
            }),
        ],
        [
          "restore",
          async (updatedAt?: string) =>
            programme.restore({
              clientId,
              templateId,
              updatedAt: updatedAt ?? (await version(templateId)),
            }),
        ],
      ] as const;
    const OLD = "2020-01-01T00:00:00.000Z";

    it("lists every template of the client, and says which this coach may change", async () => {
      await as("client").template.archive({ id: own.templateId });
      const list = await programme.list({ clientId });
      expect(
        list.map(({ id, editable, archivedAt }) => [id, editable, archivedAt !== null])
      ).toEqual([
        [own.templateId, false, true],
        [own.coachedTemplateId, true, false],
        // A former coach wrote it, so it is the client's own.
        [own.formerTemplateId, false, false],
      ]);
      for (const one of list) {
        expect(await programme.get({ clientId, templateId: one.id })).toEqual(one);
      }
      expect(list[1].template_exercises).toMatchObject([
        { exerciseId: own.exerciseId, sets: 1, exercise: { name: "cd000000-client-exercise" } },
      ]);
    });

    it("answers 'not found' for a template of anyone but this client", async () => {
      const others = [
        athleteIds.sibling.coachedTemplateId,
        athleteIds.otherClient.coachedTemplateId,
        athleteIds.coachActive.templateId,
        world.unknown,
      ];
      for (const templateId of others) {
        const before = await stored(templateId);
        expect(await outcome(programme.get({ clientId, templateId }))).toBe(
          "NOT_FOUND TEMPLATE_NOT_FOUND"
        );
        for (const [what, write] of writes(templateId)) {
          expect(await outcome(write()), what).toBe("NOT_FOUND TEMPLATE_NOT_FOUND");
          // An old page learns no more than a new one.
          expect(await outcome(write(OLD)), what).toBe("NOT_FOUND TEMPLATE_NOT_FOUND");
        }
        expect(await stored(templateId)).toEqual(before);
      }
    });

    it("writes a template that is Coached for the client at once", async () => {
      const { id, ...rest } = await programme.create({ clientId, data: data() });
      expect(rest).toEqual({});
      const { template: row, rows } = await stored(id);
      expect(row).toMatchObject({
        userId: person.client,
        coachRelationshipId: relationship.active,
        name: "By the coach",
      });
      expect(rows).toHaveLength(1);
      expect(await as("client").template.getById({ id })).toMatchObject({ coached: true });
    });

    it("changes only what was written in this relationship", async () => {
      const id = own.coachedTemplateId;
      for (const [what, write] of writes(id)) {
        expect(await write(), what).toEqual({ id });
      }
      expect((await stored(id)).template).toMatchObject({
        name: "By the coach",
        archivedAt: null,
        coachRelationshipId: relationship.active,
      });
      for (const templateId of [own.templateId, own.formerTemplateId]) {
        const before = await stored(templateId);
        for (const [what, write] of writes(templateId)) {
          expect(await outcome(write()), what).toBe("CONFLICT TEMPLATE_NOT_COACHED");
          expect(await outcome(write(OLD)), what).toBe("CONFLICT TEMPLATE_NOT_COACHED");
        }
        expect(await stored(templateId)).toEqual(before);
      }
    });

    it("refuses the second of two saves from pages of the same age", async () => {
      const templateId = own.coachedTemplateId;
      const { updatedAt } = await programme.get({ clientId, templateId });
      const page = { clientId, templateId, updatedAt: updatedAt.toISOString() };
      const newer = { ...data(), exercises: [item(own.exerciseId), item(theirs, 1)] };
      expect(await outcome(programme.update({ ...page, data: newer }))).toBe("ok");
      const saved = await stored(templateId);
      expect(saved.rows).toHaveLength(2);

      expect(await outcome(programme.update({ ...page, data: data() }))).toBe(CHANGED);
      expect(await stored(templateId)).toEqual(saved);
      // Opened again, it can be saved.
      const again = { ...page, updatedAt: await version(templateId) };
      expect(await outcome(programme.update({ ...again, data: data() }))).toBe("ok");
    });

    it("does not undo a newer archive or restore from an old page", async () => {
      for (const [index, first, second] of [
        [1, "archive", "restore"],
        [2, "restore", "archive"],
      ] as const) {
        await world.seed();
        await world.seedAthletes();
        const templateId = own.coachedTemplateId;
        const input = async () => ({ clientId, templateId, updatedAt: await version(templateId) });
        if (first === "restore") await programme.archive(await input());
        // This page shows `second`. Elsewhere the template goes there and back.
        await programme[first](await input());
        const page = await input();
        await programme[second](await input());
        await programme[first](await input());
        const saved = await stored(templateId);
        expect(await outcome(programme[second](page)), `${index} ${second}`).toBe(CHANGED);
        expect(await stored(templateId)).toEqual(saved);
      }
    });

    it("does not undo what the client saved between two coachings", async () => {
      const templateId = own.coachedTemplateId;
      const relationshipId = relationship.active;
      const page = await version(templateId);
      await as("client").coaching.end({ relationshipId });
      await as("client").template.update({ id: templateId, data: { name: "Mine now" } });
      const { token } = await as("coachActive").coach.invites.reinvite({
        relationshipId,
        startDate: START_DATE,
      });
      await as("client").coaching.invite.accept(terms(token, "active"));

      const saved = await stored(templateId);
      for (const [what, write] of writes(templateId)) {
        expect(await outcome(write(page)), what).toBe(CHANGED);
        expect(await stored(templateId), what).toEqual(saved);
      }
      expect(await outcome(writes(templateId)[0][1]())).toBe("ok");
    });

    it("refuses a change that does not say which version it saw", async () => {
      const one = { clientId, templateId: own.coachedTemplateId };
      const before = await stored(one.templateId);
      for (const change of [
        () => programme.update({ ...one, data: data() } as never),
        () => programme.archive(one as never),
        () => programme.restore(one as never),
      ]) {
        expect(await outcome(change())).toMatch(/^BAD_REQUEST/);
      }
      expect(await stored(one.templateId)).toEqual(before);
    });

    it("offers the exercises that its save takes, and no others", async () => {
      const id = (n: number) => `cd000000-0000-4000-8000-0000000000e${n}`;
      const add = (n: number, userId: string | null, isCustom: boolean | null) =>
        db
          .insert(exercises)
          .values({ id: id(n), userId, isCustom, name: `Move ${n}`, muscleGroup: "back" });
      const cases: [string, string, boolean][] = [
        ["in the library", id(0), true],
        ["in the library, from before the column", id(1), true],
        ["the client's own", own.exerciseId, true],
        ["the coach's own", athleteIds.coachActive.exerciseId, true],
        ["a former coach's, in a template of the client", id(2), true],
        ["a former coach's, in none", id(3), false],
        ["marked as library, with an owner", id(4), false],
        ["another client's of this coach", athleteIds.sibling.exerciseId, false],
        ["a stranger's", athleteIds.otherClient.exerciseId, false],
      ];
      try {
        await add(0, null, false);
        await add(1, null, null);
        await add(2, person.coachEnded, true);
        await add(3, person.coachEnded, true);
        await add(4, person.coachEnded, false);
        await as("client").template.update({
          id: own.formerTemplateId,
          data: { exercises: [item(id(2))] },
        });
        const offered = new Map(
          (await programme.exercises({ clientId })).map((one) => [one.id, one])
        );
        for (const [what, exerciseId, available] of cases) {
          expect(offered.has(exerciseId), what).toBe(available);
          const answer = available ? "ok" : "NOT_FOUND EXERCISE_NOT_AVAILABLE";
          expect(
            await outcome(programme.create({ clientId, data: data(exerciseId) })),
            what
          ).toBe(answer);
          expect(
            await outcome(
              programme.update({
                clientId,
                templateId: own.coachedTemplateId,
                updatedAt: await version(own.coachedTemplateId),
                data: data(exerciseId),
              })
            ),
            what
          ).toBe(answer);
        }
        expect(offered.get(athleteIds.coachActive.exerciseId)?.own).toBe(true);
        expect(offered.get(own.exerciseId)?.own).toBe(false);
        expect(offered.get(id(0))?.own).toBe(false);
      } finally {
        await db.delete(workoutTemplates).where(eq(workoutTemplates.userId, person.client));
        await db.delete(exercises).where(inArray(exercises.id, [id(0), id(1)]));
      }
    });

    it("refuses an exercise twice in one mode, and a field it does not know", async () => {
      const twice = { ...data(), exercises: [item(own.exerciseId), item(own.exerciseId, 1)] };
      expect(await outcome(programme.create({ clientId, data: twice }))).toBe(
        "CONFLICT EXERCISE_REPEATED"
      );
      const extra = { ...data(), coachRelationshipId: relationship.ended };
      expect(await outcome(programme.create({ clientId, data: extra }))).toMatch(
        /^BAD_REQUEST/
      );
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
                return yield* updateTemplate(me, {
                  id,
                  updatedAt: undefined,
                  data: { name: "Saved" },
                });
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
