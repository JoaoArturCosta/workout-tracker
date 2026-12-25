import { inspect } from "node:util";

import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { and, asc, eq, inArray, lt } from "drizzle-orm";
import { Client } from "pg";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CONSENT_VERSION } from "@/lib/coaching";
import {
  EFFECTIVE_FROM_LIMIT,
  INTAKE_LIMITS,
  NOTES_LIMITS,
  TARGET_LIMITS,
  type Limit,
} from "@/lib/coaching/limits";
import { addDays } from "@/lib/coaching/weeks";
import type { Database } from "@/lib/db";
import {
  clientProfiles,
  coachingRelationships,
  coachNotes,
  dailyTargets,
} from "@/lib/db/schema";
import { logServerError } from "@/server/api/log-error";
import { appRouter } from "@/server/api/root";
import { Db } from "@/server/effect/db";
import { makeAppRuntime } from "@/server/effect/runtime";
import { runProcedure } from "@/server/effect/trpc";
import { createTestDatabase } from "@/test/db";
import { createTestContext, signedInAs } from "@/test/server-context";
import { writeAsClient } from "./access";
import { saveIntake } from "./profiles";
import { edgesOf } from "./testing/edges";
import { failBlockedBy, untilBlockedBy } from "./testing/locks";
import {
  checkinWeekday,
  createWorld,
  currentWeek,
  START_DATE,
  type Person,
  type RelationshipName,
} from "./testing/world";

const INTAKE = {
  birthYear: 1991,
  heightCm: 171.5,
  goal: "Invented goal",
  targetWeightKg: 71.35,
  targetDate: "2027-06-01",
  activityLevel: "Invented activity",
  allergies: "Invented allergy",
  dislikedFoods: "Invented food",
  foodRestrictions: "Invented restriction",
  medication: "Invented medication",
};
const NOTES = {
  planLabel: "Invented plan",
  nextPaymentDate: "2027-02-01",
  notes: "Invented note",
};
const VALUES = {
  steps: 9000,
  caloriesKcal: 2100,
  proteinG: 130,
  carbsG: 210,
  fatG: 65,
  sleepHours: 8.5,
  cardioMinutesWeek: 100,
  workoutsWeek: 5,
  waterL: 3.5,
};

/** How often saves, an end and an accept happen at the same time. */
const ROUNDS = 25;

describe.skipIf(!process.env.TEST_DATABASE_URL)("client profiles", { timeout: 60_000 }, () => {
  const { db, pool } = process.env.TEST_DATABASE_URL
    ? createTestDatabase()
    : ({} as ReturnType<typeof createTestDatabase>);
  const world = createWorld(db, "c9000000");
  const { person, relationship } = world;
  const as = (name: Person) =>
    appRouter.createCaller(createTestContext({ db, userId: person[name] }));
  const intakeOf = (name: Person) => as(name).coaching.profile;
  const clients = as("coachActive").coach.clients;
  const clientId = person.client;

  beforeEach(world.seed);
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await world.clean();
    await pool.end();
  });

  /** Through the HTTP handler: a direct caller skips the error formatter. */
  const post = async (name: Person, path: string, input: unknown, on: Database = db) => {
    const response = await fetchRequestHandler({
      endpoint: "/api/trpc",
      router: appRouter,
      req: new Request(`http://localhost/api/trpc/${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(input),
      }),
      createContext: () => createTestContext({ db: on, userId: person[name] }),
      onError: logServerError,
    });
    return { status: response.status, body: await response.text() };
  };
  const refusal = (answer: Promise<unknown>) =>
    answer.then(
      () => "accepted",
      (error: Error) => error.message
    );

  const targetsOf = (name: RelationshipName) =>
    db
      .select()
      .from(dailyTargets)
      .where(eq(dailyTargets.relationshipId, relationship[name]))
      .orderBy(asc(dailyTargets.effectiveFrom));
  /** Every row of the three tables in this test's world. */
  const stored = async () => {
    const mine = Object.values(relationship);
    const [intakes, notes, targets] = await Promise.all([
      db
        .select()
        .from(clientProfiles)
        .where(inArray(clientProfiles.relationshipId, mine))
        .orderBy(asc(clientProfiles.relationshipId)),
      db
        .select()
        .from(coachNotes)
        .where(inArray(coachNotes.relationshipId, mine))
        .orderBy(asc(coachNotes.relationshipId)),
      db
        .select()
        .from(dailyTargets)
        .where(inArray(dailyTargets.relationshipId, mine))
        .orderBy(asc(dailyTargets.id)),
    ]);
    return { intakes, notes, targets };
  };

  describe("reads", () => {
    it("shows both people the intake and the targets, and the notes to the coach", async () => {
      const text = (what: string) => `${world.block}-active-${what}`;
      const intake = {
        birthYear: 1990,
        heightCm: 170.5,
        goal: text("goal"),
        targetWeightKg: 70.25,
        targetDate: "2030-01-01",
        activityLevel: text("activity"),
        allergies: text("allergies"),
        dislikedFoods: text("disliked"),
        foodRestrictions: text("restrictions"),
        medication: text("medication"),
      };
      const current = currentWeek("active");
      const [now, later] = await targetsOf("active");
      const shown = (row: typeof now) => ({
        effectiveFrom: row.effectiveFrom,
        setOn: "2026-12-01",
        values: Object.fromEntries(
          Object.keys(VALUES).map((field) => [field, row[field as keyof typeof row]])
        ),
      });
      const targets = {
        weeks: { current, next: addDays(current, 7) },
        current: shown(now),
        next: shown(later),
      };
      // Whole answers, so a field that appears fails the test.
      expect(await intakeOf("client").get()).toEqual({ intake, targets });
      expect(await clients.profile({ clientId })).toEqual({
        intake,
        targets,
        notes: {
          planLabel: text("plan"),
          nextPaymentDate: world.paymentDate("active"),
          notes: text("notes"),
        },
      });
    });

    it("answers someone without an Active coach with nothing", async () => {
      for (const name of ["solo", "formerClient", "returningClient", "coachActive"] as const) {
        expect(await intakeOf(name).get()).toBeNull();
      }
    });

    it("shows a new client empty parts and the two weeks", async () => {
      const mine = eq(clientProfiles.relationshipId, relationship.active);
      await db.delete(clientProfiles).where(mine);
      await db.delete(coachNotes).where(eq(coachNotes.relationshipId, relationship.active));
      await db.delete(dailyTargets).where(eq(dailyTargets.relationshipId, relationship.active));
      const current = currentWeek("active");
      const empty = {
        intake: null,
        targets: {
          weeks: { current, next: addDays(current, 7) },
          current: null,
          next: null,
        },
      };
      expect(await intakeOf("client").get()).toEqual(empty);
      expect(await clients.profile({ clientId })).toEqual({ ...empty, notes: null });
      const listed = (await clients.list()).find((row) => row.clientId === clientId);
      expect(listed).toMatchObject({ nextPaymentDate: null });
    });

    it("says on which day the targets were set where the client is", async () => {
      // 23:30 the evening before in São Paulo.
      const updatedAt = new Date("2026-12-10T02:30:00Z");
      await db
        .update(dailyTargets)
        .set({ updatedAt })
        .where(eq(dailyTargets.id, world.targetId("active", 0)));
      expect((await intakeOf("client").get())?.targets.current?.setOn).toBe("2026-12-09");
      const { targets } = await clients.profile({ clientId });
      expect(targets.current?.setOn).toBe("2026-12-09");
    });
  });

  describe("the intake", () => {
    it("reaches the coach as the client wrote it", async () => {
      expect(await intakeOf("client").updateIntake(INTAKE)).toEqual({ ok: true });
      expect((await intakeOf("client").get())?.intake).toEqual(INTAKE);
      expect((await clients.profile({ clientId })).intake).toEqual(INTAKE);
    });

    it("keeps a field that was not sent, and clears one that is null or blank", async () => {
      await intakeOf("client").updateIntake(INTAKE);
      await intakeOf("client").updateIntake({ goal: "Changed", medication: null, allergies: " " });
      expect((await intakeOf("client").get())?.intake).toEqual({
        ...INTAKE,
        goal: "Changed",
        medication: null,
        allergies: null,
      });
    });

    it("starts with only the fields that were sent", async () => {
      await db
        .delete(clientProfiles)
        .where(eq(clientProfiles.relationshipId, relationship.active));
      await Promise.all([
        intakeOf("client").updateIntake({ goal: "Changed" }),
        intakeOf("client").updateIntake({ heightCm: 180 }),
      ]);
      const none = Object.fromEntries(Object.keys(INTAKE).map((field) => [field, null]));
      expect((await intakeOf("client").get())?.intake).toEqual({
        ...none,
        goal: "Changed",
        heightCm: 180,
      });
    });

    it("of a client whose relationship ends first is refused and writes nothing", async () => {
      const before = await stored();
      const other = await pool.connect();
      try {
        const { rows } = await other.query("select pg_backend_pid() as pid");
        await other.query("begin");
        await other.query(
          "update coaching_relationships set status = 'Ended', ended_at = now() where id = $1",
          [relationship.active]
        );
        const answer = refusal(intakeOf("client").updateIntake(INTAKE));
        await untilBlockedBy(pool, rows[0].pid);
        await other.query("commit");
        expect(await answer).toBe("RELATIONSHIP_NOT_FOUND");
      } finally {
        other.release(true);
      }
      expect(await stored()).toEqual(before);
    });
  });

  describe("the coach's notes", () => {
    // A tab that was left open sends only what was typed in it.
    it("keep a field that was not sent, so a stale page cannot undo a newer note", async () => {
      await clients.updateNotes({ clientId, ...NOTES });
      await clients.updateNotes({ clientId, notes: "Newer note" });
      expect(await clients.updateNotes({ clientId, nextPaymentDate: "2027-03-01" })).toEqual({
        ok: true,
      });
      expect((await clients.profile({ clientId })).notes).toEqual({
        ...NOTES,
        notes: "Newer note",
        nextPaymentDate: "2027-03-01",
      });
      await clients.updateNotes({ clientId, notes: null });
      expect((await clients.profile({ clientId })).notes).toMatchObject({
        planLabel: NOTES.planLabel,
        notes: null,
      });
    });

    it("start with only the fields that were sent", async () => {
      await db.delete(coachNotes).where(eq(coachNotes.relationshipId, relationship.active));
      await Promise.all([
        clients.updateNotes({ clientId, planLabel: "Changed" }),
        clients.updateNotes({ clientId, notes: "Changed" }),
      ]);
      expect((await clients.profile({ clientId })).notes).toEqual({
        planLabel: "Changed",
        nextPaymentDate: null,
        notes: "Changed",
      });
    });

    it("are not touched by a request without a field", async () => {
      const before = await stored();
      const { status } = await post("coachActive", "coach.clients.updateNotes", { clientId });
      expect(status).toBe(400);
      expect(await stored()).toEqual(before);
    });

    it("put the payment date in the list", async () => {
      expect(await clients.updateNotes({ clientId, ...NOTES })).toEqual({ ok: true });
      expect((await clients.profile({ clientId })).notes).toEqual(NOTES);
      const dates = async () =>
        Object.fromEntries(
          (await clients.list()).map((row) => [row.relationshipId, row.nextPaymentDate])
        );
      const others = {
        [relationship.sibling]: world.paymentDate("sibling"),
        [relationship.open]: null,
        [relationship.returning]: null,
        [relationship.former]: null,
      };
      expect(await dates()).toEqual({
        ...others,
        [relationship.active]: NOTES.nextPaymentDate,
      });

      const cleared = { planLabel: " ", nextPaymentDate: null, notes: null };
      await clients.updateNotes({ clientId, ...cleared });
      expect((await clients.profile({ clientId })).notes).toEqual({
        ...cleared,
        planLabel: null,
      });
      expect(await dates()).toEqual({ ...others, [relationship.active]: null });
    });
  });

  describe("Daily targets", () => {
    const current = currentWeek("active");
    const next = addDays(current, 7);

    it("change the week they are saved for and no earlier one", async () => {
      await db.insert(dailyTargets).values(
        [-7, -21, -28].map((days) => ({
          relationshipId: relationship.active,
          effectiveFrom: addDays(current, days),
          ...VALUES,
          steps: 5000 - days,
          updatedAt: new Date("2026-11-01T10:00:00Z"),
        }))
      );
      const earlier = () =>
        db
          .select()
          .from(dailyTargets)
          .where(
            and(
              eq(dailyTargets.relationshipId, relationship.active),
              lt(dailyTargets.effectiveFrom, current)
            )
          )
          .orderBy(asc(dailyTargets.effectiveFrom));
      const others = async () =>
        (await stored()).targets.filter((row) => row.relationshipId !== relationship.active);
      const before = { earlier: await earlier(), others: await others() };
      expect(before.earlier).toHaveLength(4);

      for (const [effectiveFrom, steps] of [
        [current, 1],
        [current, 2],
        [next, 3],
        [next, 4],
      ] as const) {
        const answer = await clients.setTargets({
          clientId,
          effectiveFrom,
          values: { ...VALUES, steps },
        });
        expect(answer).toEqual({ ok: true });
        expect({ earlier: await earlier(), others: await others() }).toEqual(before);
      }
      const saved = (await targetsOf("active")).filter((row) => row.effectiveFrom >= current);
      expect(saved).toMatchObject([
        { effectiveFrom: current, ...VALUES, steps: 2 },
        { effectiveFrom: next, ...VALUES, steps: 4 },
      ]);
    });

    it("of next week start from those in force, and one change keeps the rest", async () => {
      await db
        .delete(dailyTargets)
        .where(eq(dailyTargets.id, world.targetId("active", 1)));
      const { targets } = await clients.profile({ clientId });
      expect(targets.next).toBeNull();
      const inForce = targets.current!.values;
      await clients.setTargets({
        clientId,
        effectiveFrom: targets.weeks.next,
        values: { ...inForce, waterL: 4.5 },
      });
      const after = (await clients.profile({ clientId })).targets;
      expect(after.current).toEqual(targets.current);
      expect(after.next?.values).toEqual({ ...inForce, waterL: 4.5 });
    });

    it.each([-7, -1, 1, 6, 8, 14])("are refused %i days from this week", async (days) => {
      const before = await stored();
      const effectiveFrom = addDays(current, days);
      expect(await refusal(clients.setTargets({ clientId, effectiveFrom, values: VALUES }))).toBe(
        "TARGETS_WEEK_PASSED"
      );
      expect(await stored()).toEqual(before);
    });

    // `sibling` is in Tokyo and has the Check-in day Thursday. The device they
    // opened last is in São Paulo, and must decide nothing.
    it.each([
      ["2027-01-06T14:59:00Z", "2026-12-31"],
      ["2027-01-06T15:00:00Z", "2027-01-07"],
    ])("start on the client's own day: at %s in the week of %s", async (now, week) => {
      expect(checkinWeekday("sibling")).toBe(4);
      vi.useFakeTimers({ toFake: ["Date"], now: new Date(now) });
      const one = { clientId: person.sibling, values: VALUES };
      const weeks = { current: week, next: addDays(week, 7) };
      expect((await clients.profile(one)).targets.weeks).toEqual(weeks);
      expect((await intakeOf("sibling").get())?.targets.weeks).toEqual(weeks);
      for (const [days, answer] of [
        [-7, "TARGETS_WEEK_PASSED"],
        [0, "accepted"],
        [7, "accepted"],
        [14, "TARGETS_WEEK_PASSED"],
      ] as const) {
        const effectiveFrom = addDays(week, days);
        expect(await refusal(clients.setTargets({ ...one, effectiveFrom }))).toBe(answer);
      }
    });

    it("saved several times at once leave one row for the week", async () => {
      const steps = [1, 2, 3, 4];
      await Promise.all(
        steps.map((steps) =>
          clients.setTargets({
            clientId,
            effectiveFrom: current,
            values: { ...VALUES, steps },
          })
        )
      );
      const rows = (await targetsOf("active")).filter((row) => row.effectiveFrom === current);
      expect(rows).toHaveLength(1);
      expect(steps).toContain(rows[0].steps);
    });
  });

  it("closes to both when the relationship ends, and opens again for the same coach", async () => {
    await intakeOf("client").updateIntake(INTAKE);
    const mine = async () => ({
      client: await intakeOf("client").get(),
      coach: await clients.profile({ clientId }),
    });
    const before = { rows: await stored(), read: await mine() };
    await clients.end({ clientId });
    expect(await intakeOf("client").get()).toBeNull();
    expect(await refusal(clients.profile({ clientId }))).toBe("CLIENT_NOT_FOUND");
    expect(await refusal(clients.updateNotes({ clientId, ...NOTES }))).toBe("CLIENT_NOT_FOUND");
    expect(await refusal(intakeOf("client").updateIntake(INTAKE))).toBe(
      "RELATIONSHIP_NOT_FOUND"
    );
    const listed = (await clients.list()).find(
      (row) => row.relationshipId === relationship.active
    );
    expect(listed).toMatchObject({ status: "Ended", nextPaymentDate: null });
    expect(await stored()).toEqual(before.rows);

    const { token } = await as("coachActive").coach.invites.reinvite({
      relationshipId: relationship.active,
      startDate: START_DATE,
    });
    await as("client").coaching.invite.accept({
      token,
      consentVersion: CONSENT_VERSION,
      startDate: START_DATE,
      checkinWeekday: checkinWeekday("active"),
      locale: "pt-PT",
      timeZone: "America/Sao_Paulo",
    });
    expect(await stored()).toEqual(before.rows);
    expect(await mine()).toEqual(before.read);
  });

  it("saves, an end and an accept at the same time never wait in a circle", async () => {
    const answers: Record<string, number> = {};
    const count = async (name: string, answer: Promise<unknown>) => {
      const key = `${name}: ${await refusal(answer)}`;
      answers[key] = (answers[key] ?? 0) + 1;
    };
    /** Another coach invited this client again. It works once the end is committed. */
    const acceptOther = async () => {
      for (;;) {
        const accepted = as("client").coaching.invite.accept({
          token: world.token("invited"),
          consentVersion: CONSENT_VERSION,
          startDate: START_DATE,
          checkinWeekday: checkinWeekday("invited"),
          locale: "pt-PT",
          timeZone: "Europe/Lisbon",
        });
        if ((await refusal(accepted)) !== "HAS_COACH") return accepted;
      }
    };
    for (let round = 0; round < ROUNDS; round++) {
      await world.seed();
      const goal = `round ${round}`;
      const actions = [
        () => count("intake", intakeOf("client").updateIntake({ goal })),
        () => count("notes", clients.updateNotes({ clientId, ...NOTES })),
        () =>
          count(
            "targets",
            clients.setTargets({
              clientId,
              effectiveFrom: currentWeek("active"),
              values: VALUES,
            })
          ),
        () => count("end", clients.end({ clientId })),
        () => count("accept", acceptOther()),
        // These two reach the new coach if the accept is first.
        () => count("intake", intakeOf("client").updateIntake({ medication: goal })),
        () => count("intake", intakeOf("client").updateIntake({ allergies: goal })),
      ];
      // Another one goes first in each round.
      const from = round % actions.length;
      await Promise.all(
        [...actions.slice(from), ...actions.slice(0, from)].map((action) => action())
      );
      const active = await db
        .select({ id: coachingRelationships.id })
        .from(coachingRelationships)
        .where(
          and(
            eq(coachingRelationships.clientId, clientId),
            eq(coachingRelationships.status, "Active")
          )
        );
      expect(active).toEqual([{ id: relationship.invited }]);
    }
    const allowed = {
      intake: ["accepted", "RELATIONSHIP_NOT_FOUND"],
      notes: ["accepted", "CLIENT_NOT_FOUND"],
      targets: ["accepted", "CLIENT_NOT_FOUND"],
      end: ["accepted"],
      accept: ["accepted"],
    };
    const known = Object.entries(allowed).flatMap(([name, all]) =>
      all.map((answer) => `${name}: ${answer}`)
    );
    expect(Object.keys(answers).filter((answer) => !known.includes(answer))).toEqual([]);
  });

  describe("a value the tables cannot hold", () => {
    const week = currentWeek("active");
    const targets = { clientId, effectiveFrom: week, values: VALUES };
    const cases: {
      name: string;
      caller: Person;
      path: string;
      limits: Record<string, Limit>;
      input: (field: string, value: unknown) => object;
      saved: () => Promise<object | undefined>;
    }[] = [
      {
        name: "of the intake",
        caller: "client",
        path: "coaching.profile.updateIntake",
        limits: INTAKE_LIMITS,
        input: (field, value) => ({ ...INTAKE, [field]: value }),
        saved: async () =>
          (await stored()).intakes.find((row) => row.relationshipId === relationship.active),
      },
      {
        name: "of the notes",
        caller: "coachActive",
        path: "coach.clients.updateNotes",
        limits: NOTES_LIMITS,
        input: (field, value) => ({ clientId, ...NOTES, [field]: value }),
        saved: async () =>
          (await stored()).notes.find((row) => row.relationshipId === relationship.active),
      },
      {
        name: "of the targets",
        caller: "coachActive",
        path: "coach.clients.setTargets",
        limits: TARGET_LIMITS,
        input: (field, value) => ({ ...targets, values: { ...VALUES, [field]: value } }),
        saved: async () =>
          (await targetsOf("active")).find((row) => row.effectiveFrom === week),
      },
    ];
    /** Every statement that reached Postgres. */
    const spyOnStatements = () => {
      const query = vi.spyOn(Client.prototype, "query");
      return () =>
        query.mock.calls.map(([statement]) => {
          const one = statement as unknown as string | { text: string };
          return typeof one === "string" ? one : one.text;
        });
    };
    const isWrite = (statement: string) => /^\s*(insert|update|delete)/i.test(statement);

    it.each(cases)("$name is refused before a write is sent", async (one) => {
      const statements = spyOnStatements();
      const written = () => statements().filter(isWrite).length;
      for (const [field, limit] of Object.entries(one.limits)) {
        const { inside, outside } = edgesOf(limit);
        for (const value of inside) {
          const before = written();
          const { status } = await post(one.caller, one.path, one.input(field, value));
          expect({ field, value, status }).toEqual({ field, value, status: 200 });
          expect(await one.saved()).toMatchObject({ [field]: value });
          expect(written()).toBe(before + 1);
        }
        const more =
          "maxLength" in limit
            ? ["a\0b"]
            : "decimals" in limit
              ? [limit.min + 0.5 / 10 ** limit.decimals]
              : ["2027-02-30", "20270-01-01"];
        const before = { rows: await stored(), written: written() };
        for (const value of [...outside, ...more]) {
          const { status } = await post(one.caller, one.path, one.input(field, value));
          expect({ field, value, status }).toEqual({ field, value, status: 400 });
        }
        expect({ rows: await stored(), written: written() }).toEqual(before);
      }
    });

    it("of the first day of a week is refused before a write is sent", async () => {
      const statements = spyOnStatements();
      const answer = async (effectiveFrom: unknown) =>
        (await post("coachActive", "coach.clients.setTargets", { ...targets, effectiveFrom }))
          .status;
      const { inside, outside } = edgesOf(EFFECTIVE_FROM_LIMIT);
      for (const value of inside) expect(await answer(value)).toBe(409);
      for (const value of [...outside, "a\0b", null]) expect(await answer(value)).toBe(400);
      expect(statements().filter(isWrite)).toEqual([]);
    });

    const intake = { ...INTAKE };
    const notes = { clientId, ...NOTES };
    it.each([
      ["client", "coaching.profile.updateIntake", intake, { notes: "x" }],
      ["client", "coaching.profile.updateIntake", intake, { relationshipId: relationship.other }],
      ["coachActive", "coach.clients.updateNotes", notes, { goal: "x" }],
      ["coachActive", "coach.clients.setTargets", targets, { notes: "x" }],
      ["coachActive", "coach.clients.setTargets", targets, { values: { ...VALUES, notes: "x" } }],
    ] as const)("%s gets 400 from %s for a field nobody listed", async (caller, path, input, more) => {
      const before = await stored();
      expect((await post(caller, path, { ...input, ...more })).status).toBe(400);
      expect(await stored()).toEqual(before);
      expect((await post(caller, path, input)).status).toBe(200);
    });
  });

  describe("the log", () => {
    const SECRET = "Invented secret medication";
    const secret = { ...INTAKE, medication: SECRET, goal: `${SECRET} goal` };
    /** Everything the console would print, also from nested errors. */
    const spyOnLog = () => {
      const spies = (["error", "warn", "info", "log", "debug"] as const).map((level) =>
        vi.spyOn(console, level).mockImplementation(() => {})
      );
      return () =>
        spies.flatMap((spy) =>
          spy.mock.calls.map((call) => call.map((part) => inspect(part, { depth: 20 })).join(" "))
        );
    };

    it("holds nothing about a refused request, nor does the answer hold the text", async () => {
      const logged = spyOnLog();
      const answers = [
        await post("client", "coaching.profile.updateIntake", { ...secret, birthYear: 1 }),
        await post("client", "coaching.profile.updateIntake", { ...secret, allergies: `${SECRET}\0` }),
        await post("client", "coaching.profile.updateIntake", { ...secret, extra: SECRET }),
        await post("client", "coaching.profile.updateIntake", { ...secret, goal: SECRET.repeat(100) }),
        await post("formerClient", "coaching.profile.updateIntake", secret),
        await post("coachOther", "coach.clients.updateNotes", { clientId, ...NOTES, notes: SECRET }),
        await post("client", "coach.clients.updateNotes", { clientId, ...NOTES, notes: SECRET }),
      ];
      expect(answers.map(({ status }) => status)).toEqual([400, 400, 400, 400, 404, 404, 403]);
      expect(answers.map(({ body }) => body).join()).not.toContain(SECRET);
      expect(logged()).toEqual([]);
    });

    it("holds the statement of a failed query without its values", async () => {
      const other = await pool.connect();
      const logged = spyOnLog();
      try {
        const { rows } = await other.query("select pg_backend_pid() as pid");
        const fail = async (name: Person, path: string, input: object) => {
          const answer = post(name, path, input);
          await failBlockedBy(pool, rows[0].pid);
          return answer;
        };
        await other.query("begin");
        for (const table of ["client_profiles", "coach_notes"]) {
          await other.query(
            `select 1 from ${table} where relationship_id = $1 for update`,
            [relationship.active]
          );
        }
        const answers = [
          await fail("client", "coaching.profile.updateIntake", secret),
          await fail("coachActive", "coach.clients.updateNotes", {
            clientId,
            ...NOTES,
            notes: SECRET,
          }),
        ];
        expect(answers.map(({ status }) => status)).toEqual([500, 500]);
        expect(answers.map(({ body }) => body).join()).not.toContain(SECRET);
      } finally {
        other.release(true);
      }
      const lines = logged();
      expect(lines).toHaveLength(2);
      expect(lines[0]).toMatch(/57P01/);
      expect(lines[0]).toContain('insert into "client_profiles"');
      expect(lines[1]).toContain('insert into "coach_notes"');
      expect(lines.join()).not.toMatch(/Invented|71\.35/);
    });

    // The input refuses this value first. Only a mistake in the code gets here.
    it("holds the name of a check that refused a row, and nothing of the row", async () => {
      const logged = spyOnLog();
      const save = runProcedure(
        makeAppRuntime(db),
        Db.use((one) =>
          one.transaction(
            writeAsClient(signedInAs(clientId), (athlete) =>
              saveIntake(athlete, { ...secret, birthYear: 1 })
            )
          )
        )
      );
      const error = await save.then(
        () => null,
        (error) => error
      );
      logServerError({ path: "x", error });
      const lines = logged();
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain("client_profiles_range_check");
      expect(lines[0]).not.toMatch(/Invented|71\.35/);
    });
  });
});
