import { inspect } from "node:util";

import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { and, asc, eq, inArray } from "drizzle-orm";
import { Client } from "pg";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CONSENT_VERSION } from "@/lib/coaching";
import { DAY_LIMITS, SCORE_LIMITS, WEEKLY_NOTE_LIMIT } from "@/lib/coaching/limits";
import { addDays } from "@/lib/coaching/weeks";
import type { Database } from "@/lib/db";
import {
  coachingRelationships,
  dailyCheckins,
  dailyTargets,
  weeklyCheckins,
  workoutSessions,
} from "@/lib/db/schema";
import { logServerError } from "@/server/api/log-error";
import { appRouter } from "@/server/api/root";
import { Db } from "@/server/effect/db";
import { makeAppRuntime } from "@/server/effect/runtime";
import { runProcedure } from "@/server/effect/trpc";
import { createTestDatabase } from "@/test/db";
import { createTestContext, signedInAs } from "@/test/server-context";
import { clientIdInput, findCoach, findSubject, writeAsClient } from "./access";
import { readWeeks, saveDay, saveWeek } from "./checkins";
import { ClientWeekOutput } from "./outputs";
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

const DAY = {
  weightKg: 81.35,
  caloriesKcal: 2100,
  proteinG: 130,
  carbsG: 210,
  fatG: 65,
  sleepHours: 7.5,
  steps: 9000,
  cardioMinutes: 25,
};
const NO_DAY = Object.fromEntries(Object.keys(DAY).map((field) => [field, null]));
const SCORES = { adherence: 8, hunger: 4, sleepQuality: 7, energy: 6, stress: 3, drive: 9 };
const WEEK = { ...SCORES, summary: "Invented week" };
const NO_TARGETS = {
  steps: null,
  caloriesKcal: null,
  proteinG: null,
  carbsG: null,
  fatG: null,
  sleepHours: null,
  cardioMinutesWeek: null,
  workoutsWeek: null,
  waterL: null,
};
/** Saves that start at the same time, over and over. */
const ROUNDS = 25;
const past = new Date("2026-06-01T10:00:00Z");

describe.skipIf(!process.env.TEST_DATABASE_URL)("check-ins", { timeout: 60_000 }, () => {
  const { db, pool } = process.env.TEST_DATABASE_URL
    ? createTestDatabase()
    : ({} as ReturnType<typeof createTestDatabase>);
  const world = createWorld(db, "ca000000");
  const { person, relationship } = world;
  const as = (name: Person) =>
    appRouter.createCaller(createTestContext({ db, userId: person[name] }));
  const mine = as("client").checkin;
  const today = new Date().toISOString().slice(0, 10);

  beforeEach(async () => {
    await world.seed();
    await world.seedAthletes();
  });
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

  /** Every check-in of this test's world. */
  const stored = async () => ({
    days: await db
      .select()
      .from(dailyCheckins)
      .where(inArray(dailyCheckins.userId, Object.values(person)))
      .orderBy(asc(dailyCheckins.id)),
    weeks: await db
      .select()
      .from(weeklyCheckins)
      .where(inArray(weeklyCheckins.relationshipId, Object.values(relationship)))
      .orderBy(asc(weeklyCheckins.id)),
  });
  const dayOf = async (name: Person, localDate: string) => {
    const rows = await db
      .select()
      .from(dailyCheckins)
      .where(and(eq(dailyCheckins.userId, person[name]), eq(dailyCheckins.localDate, localDate)));
    expect(rows.length).toBeLessThan(2);
    return rows[0];
  };
  const logDays = (name: Person, days: Record<string, Partial<typeof DAY>>) =>
    db.insert(dailyCheckins).values(
      Object.entries(days).map(([localDate, values]) => ({
        userId: person[name],
        localDate,
        ...values,
        updatedAt: past,
      }))
    );

  const setTargets = (rows: Record<string, Partial<Record<keyof typeof NO_TARGETS, number | null>>>) =>
    db.insert(dailyTargets).values(
      Object.entries(rows).map(([effectiveFrom, values]) => ({
        relationshipId: relationship.active,
        effectiveFrom,
        ...values,
        updatedAt: past,
      }))
    );
  const answer = (
    weekStart: string,
    summary: string,
    name: RelationshipName = "active",
    updatedAt = past
  ) =>
    db.insert(weeklyCheckins).values({
      relationshipId: relationship[name],
      weekStart,
      ...SCORES,
      summary,
      updatedAt,
    });

  /** Sets the clock, and gives the client Monday weeks in Lisbon from `startDate` on. */
  const at = async (
    now: string,
    { startDate = "2026-07-01", timeZone = "Europe/Lisbon", checkinWeekday = 1 } = {}
  ) => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(now) });
    await db
      .update(coachingRelationships)
      .set({ startDate, timeZone, checkinWeekday })
      .where(eq(coachingRelationships.id, relationship.active));
  };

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

  /** Ends the relationship while `save` waits, and answers with what became of it. */
  const endDuring = async (save: () => Promise<unknown>) => {
    const other = await pool.connect();
    try {
      const { rows } = await other.query("select pg_backend_pid() as pid");
      await other.query("begin");
      await other.query(
        "update coaching_relationships set status = 'Ended', ended_at = now() where id = $1",
        [relationship.active]
      );
      const answer = refusal(save());
      await untilBlockedBy(pool, rows[0].pid);
      await other.query("commit");
      return await answer;
    } finally {
      other.release(true);
    }
  };

  describe("a day", () => {
    it("keeps a value that was not sent, and clears one that is null", async () => {
      expect(await mine.saveDay({ date: today, values: DAY })).toEqual({ ok: true });
      expect(await dayOf("client", today)).toMatchObject(DAY);
      await mine.saveDay({ date: today, values: { steps: 0, weightKg: null } });
      const row = await dayOf("client", today);
      expect(row).toMatchObject({ ...DAY, steps: 0, weightKg: null });
      expect(row.updatedAt.getTime()).toBeGreaterThan(Date.now() - 60_000);
    });

    it("starts with only the values that were sent", async () => {
      await mine.saveDay({ date: today, values: { sleepHours: 8 } });
      expect(await dayOf("client", today)).toMatchObject({ ...NO_DAY, sleepHours: 8 });
    });

    it("changes one date of one person and nothing else", async () => {
      const dates = [-8, -7, -1, 0, 1].map((days) => addDays(today, days));
      const days = Object.fromEntries(dates.map((date) => [date, { steps: 4000 }]));
      const names = ["client", "sibling", "otherClient", "solo"] as const;
      // On a Friday the world has one of these dates already.
      await db
        .delete(dailyCheckins)
        .where(inArray(dailyCheckins.userId, names.map((name) => person[name])));
      for (const name of names) await logDays(name, days);
      const others = async () => {
        const { days, weeks } = await stored();
        return {
          weeks,
          days: days.filter((row) => row.userId !== person.client || row.localDate !== today),
        };
      };
      const before = await others();
      expect(before.days.length).toBeGreaterThan(19);
      await mine.saveDay({ date: today, values: DAY });
      expect(await others()).toEqual(before);
      expect(await dayOf("client", today)).toMatchObject(DAY);
    });

    it("keeps every value when several devices make the first save at once", async () => {
      for (let round = 0; round < ROUNDS; round++) {
        await db.delete(dailyCheckins).where(eq(dailyCheckins.userId, person.client));
        await Promise.all([
          mine.saveDay({ date: today, values: { weightKg: 80.5 } }),
          mine.saveDay({ date: today, values: { steps: round } }),
          mine.saveDay({ date: today, values: { sleepHours: 7 } }),
        ]);
        expect(await dayOf("client", today)).toMatchObject({
          ...NO_DAY,
          weightKg: 80.5,
          steps: round,
          sleepHours: 7,
        });
      }
    });

    it("of a client whose relationship ends first is saved as their own", async () => {
      const { weeks } = await stored();
      const save = () => mine.saveDay({ date: today, values: DAY });
      expect(await endDuring(save)).toBe("accepted");
      expect(await dayOf("client", today)).toMatchObject(DAY);
      expect((await stored()).weeks).toEqual(weeks);
    });

    it("that was open only to a client is refused if the relationship ends first", async () => {
      await at("2026-08-05T12:00:00Z");
      const before = await stored();
      const save = () => mine.saveDay({ date: "2026-08-03", values: DAY });
      expect(await endDuring(save)).toBe("CHECKIN_DAY_NOT_OPEN");
      expect(await stored()).toEqual(before);
    });

    it.each(["solo", "formerClient", "returningClient", "coachActive"] as const)(
      "is saved for someone without an Active coach, who has no week to read: %s",
      async (name) => {
        const others = async () => {
          const { days, weeks } = await stored();
          return { weeks, days: days.filter((row) => row.userId !== person[name]) };
        };
        const before = await others();
        const { checkin } = as(name);
        expect(await checkin.saveDay({ date: today, values: DAY })).toEqual({ ok: true });
        expect(await dayOf(name, today)).toMatchObject(DAY);
        expect(await refusal(checkin.week({ date: today, today }))).toBe(
          "RELATIONSHIP_NOT_FOUND"
        );
        expect(await others()).toEqual(before);
      }
    );

    // It is Thursday 2 July 2026 in UTC, and already Friday in Lisbon. A week of
    // anyone's would open more days than these.
    it.each(["solo", "formerClient", "returningClient", "coachActive"] as const)(
      "without an Active coach is open only while it is today somewhere: %s",
      async (name) => {
        await at("2026-07-02T23:30:00Z");
        const save = (date: string) =>
          refusal(as(name).checkin.saveDay({ date, values: { weightKg: 80.5 } }));
        for (const date of ["2026-07-01", "2026-07-02", "2026-07-03"]) {
          expect(await save(date)).toBe("accepted");
          expect(await dayOf(name, date)).toMatchObject({ weightKg: 80.5 });
        }
        const before = await stored();
        for (const date of ["2026-06-30", "2026-07-04", "2000-01-01", "2100-12-31"]) {
          expect({ date, answer: await save(date) }).toEqual({
            date,
            answer: "CHECKIN_DAY_NOT_OPEN",
          });
        }
        expect(await stored()).toEqual(before);
      }
    );

    // Monday 3 August 2026 is the Check-in day. At 23:30 in UTC it is still Sunday in
    // São Paulo, 00:30 on Monday in Lisbon and 08:30 in Tokyo.
    it.each([
      ["2026-08-02T23:30:00Z", "2026-07-20", "2026-08-03"],
      ["2026-08-03T12:00:00Z", "2026-07-20", "2026-08-04"],
      ["2026-08-04T12:00:00Z", "2026-07-27", "2026-08-05"],
      // The clocks went back on Sunday 25 October, and it is 00:30 on Monday.
      ["2026-10-26T00:30:00Z", "2026-10-12", "2026-10-27"],
    ])("can be saved at %s from %s to %s", async (now, first, last) => {
      await at(now);
      const save = (date: string) => refusal(mine.saveDay({ date, values: { steps: 1 } }));
      for (const date of [first, last]) {
        expect(await save(date)).toBe("accepted");
        expect(await dayOf("client", date)).toMatchObject({ steps: 1 });
      }
      const before = await stored();
      for (const date of [addDays(first, -1), addDays(last, 1), "2000-01-01", "2100-12-31"]) {
        expect({ date, answer: await save(date) }).toEqual({
          date,
          answer: "CHECKIN_DAY_NOT_OPEN",
        });
      }
      expect(await stored()).toEqual(before);
    });

    // On a Wednesday, with weeks that start on Thursday or on Tuesday.
    it.each([
      [4, "2026-07-23"],
      [2, "2026-07-28"],
    ])("is open by the client's own Check-in day: %s", async (checkinWeekday, first) => {
      await at("2026-08-05T12:00:00Z", { checkinWeekday });
      const save = (date: string) => refusal(mine.saveDay({ date, values: { steps: 1 } }));
      expect(await save(first)).toBe("accepted");
      expect(await save(addDays(first, -1))).toBe("CHECKIN_DAY_NOT_OPEN");
    });

    it("can be from before the start, and then only the client sees it", async () => {
      await at("2026-08-05T12:00:00Z", { startDate: "2026-08-05" });
      await mine.saveDay({ date: "2026-08-04", values: { steps: 1000 } });
      await mine.saveDay({ date: "2026-08-05", values: { steps: 5000 } });
      const week = await mine.week({ date: "2026-08-05", today: "2026-08-05" });
      expect(week.days.map(({ localDate }) => localDate)).toEqual(["2026-08-04", "2026-08-05"]);
      expect(week.sharedFrom).toBe("2026-08-05");
      expect(week.summary.averages.steps).toEqual({ average: 5000, days: 1 });
    });
  });

  describe("the latest weight", () => {
    it("is of the latest of their own days that has one", async () => {
      const { solo } = person;
      await db.delete(dailyCheckins).where(eq(dailyCheckins.userId, solo));
      const latest = () => as("solo").checkin.latestWeight();
      // Everyone else has one.
      expect(await latest()).toBeNull();
      await logDays("solo", { "2026-08-04": { steps: 9000 } });
      expect(await latest()).toBeNull();
      // Neither the first nor the last to be written.
      await logDays("solo", {
        "2026-08-01": { weightKg: 80.5 },
        "2026-08-03": { weightKg: 79.05, steps: 1 },
        "2025-12-31": { weightKg: 90 },
      });
      expect(await latest()).toEqual({ date: "2026-08-03", weightKg: 79.05 });
    });

    it("follows a save, a correction and a weight that is cleared", async () => {
      await db.delete(dailyCheckins).where(eq(dailyCheckins.userId, person.solo));
      const { checkin } = as("solo");
      const yesterday = addDays(today, -1);
      await checkin.saveDay({ date: yesterday, values: { weightKg: 81 } });
      await checkin.saveDay({ date: today, values: { weightKg: 80 } });
      await checkin.saveDay({ date: today, values: { weightKg: 80.25 } });
      expect(await checkin.latestWeight()).toEqual({ date: today, weightKg: 80.25 });
      await checkin.saveDay({ date: today, values: { weightKg: null } });
      expect(await checkin.latestWeight()).toEqual({ date: yesterday, weightKg: 81 });
    });

    it("is the client's own from before the start, and the coach does not see it", async () => {
      const early = addDays(START_DATE, -1);
      await db.delete(dailyCheckins).where(eq(dailyCheckins.userId, person.client));
      await logDays("client", { [early]: { weightKg: 79.65 } });
      expect(await mine.latestWeight()).toEqual({ date: early, weightKg: 79.65 });
      const { week } = await as("coachActive").coach.reviews.week({
        clientId: person.client,
        date: START_DATE,
      });
      expect(week.days).toEqual([]);
      expect(week.summary.averages.weightKg).toEqual({ average: null, days: 0 });
      expect(JSON.stringify(week)).not.toContain("79.65");
    });
  });

  describe("a week", () => {
    const weekStart = addDays(currentWeek("active"), -7);
    const weekOf = async (name: RelationshipName, weekStart: string) =>
      (await stored()).weeks.filter(
        (row) => row.relationshipId === relationship[name] && row.weekStart === weekStart
      );

    it("changed from an old page keeps a newer note and score", async () => {
      await mine.saveWeek({ weekStart, ...WEEK });
      // One page read that answer. Then another device corrected it.
      await mine.saveWeek({ weekStart, energy: 2, summary: "A newer note" });
      await mine.saveWeek({ weekStart, hunger: 9 });
      expect(await weekOf("active", weekStart)).toMatchObject([
        { ...WEEK, hunger: 9, energy: 2, summary: "A newer note" },
      ]);
      await mine.saveWeek({ weekStart, summary: null });
      expect(await weekOf("active", weekStart)).toMatchObject([
        { ...WEEK, hunger: 9, energy: 2, summary: null },
      ]);
    });

    /** Reads the week as a page does, and saves later with all that it learned. */
    const openPage = async () => {
      const { relationshipId, checkin } = await mine.week({ date: weekStart, today });
      const updatedAt = checkin?.updatedAt.toISOString() ?? null;
      return (answers: Partial<typeof WEEK>) =>
        refusal(mine.saveWeek({ weekStart, ...answers, relationshipId, updatedAt }));
    };
    /** The client ends their coaching and accepts another coach, with the same weeks. */
    const changeCoach = async () => {
      const terms = { startDate: START_DATE, checkinWeekday: checkinWeekday("active") };
      await db
        .update(coachingRelationships)
        .set(terms)
        .where(eq(coachingRelationships.id, relationship.invited));
      const { coaching } = as("client");
      await coaching.end({ relationshipId: relationship.active });
      await coaching.invite.accept({
        ...terms,
        token: world.token("invited"),
        consentVersion: CONSENT_VERSION,
        locale: "pt-PT",
        timeZone: "Europe/Lisbon",
      });
    };

    it("typed for one coach is not sent to the next one", async () => {
      const save = await openPage();
      await changeCoach();
      const before = await stored();
      expect(await save(WEEK)).toBe("RELATIONSHIP_NOT_FOUND");
      expect(await stored()).toEqual(before);
      expect(await (await openPage())(WEEK)).toBe("accepted");
      expect(await weekOf("invited", weekStart)).toMatchObject([WEEK]);
      expect(await weekOf("active", weekStart)).toEqual([]);
    });

    it("first sent from an old page keeps the newer scores", async () => {
      const save = await openPage();
      const newer = { ...WEEK, hunger: 9, energy: 1, summary: "From another device" };
      await mine.saveWeek({ weekStart, ...newer });
      const before = await stored();
      expect(await save(WEEK)).toBe("CHECKIN_WEEK_CHANGED");
      expect(await stored()).toEqual(before);
      expect(await weekOf("active", weekStart)).toMatchObject([newer]);
      // Read again, it can be sent.
      expect(await (await openPage())(WEEK)).toBe("accepted");
      expect(await weekOf("active", weekStart)).toMatchObject([WEEK]);
    });

    it("corrected from a page that read an older one changes nothing", async () => {
      await answer(weekStart, "Sent");
      const [old, other] = [await openPage(), await openPage()];
      expect(await other({ energy: 2 })).toBe("accepted");
      const before = await stored();
      for (const answers of [{ hunger: 9 }, { energy: 3 }, { summary: null! }, WEEK]) {
        expect({ answers, is: await old(answers) }).toEqual({ answers, is: "CHECKIN_WEEK_CHANGED" });
      }
      expect(await stored()).toEqual(before);
      // One was read, and it is gone.
      await db
        .delete(weeklyCheckins)
        .where(eq(weeklyCheckins.relationshipId, relationship.active));
      expect(await old(WEEK)).toBe("CHECKIN_WEEK_CHANGED");
      expect(await weekOf("active", weekStart)).toEqual([]);
    });

    it("sent again after its answer was lost is taken", async () => {
      const first = await openPage();
      expect(await first(WEEK)).toBe("accepted");
      expect(await first(WEEK)).toBe("accepted");
      const correct = await openPage();
      expect(await correct({ hunger: 1, summary: "Corrected" })).toBe("accepted");
      expect(await correct({ hunger: 1, summary: "Corrected" })).toBe("accepted");
      expect(await weekOf("active", weekStart)).toMatchObject([
        { ...WEEK, hunger: 1, summary: "Corrected" },
      ]);
    });

    it("first sent from two devices at once is taken from one of them", async () => {
      for (let round = 0; round < ROUNDS; round++) {
        await db.delete(weeklyCheckins).where(eq(weeklyCheckins.relationshipId, relationship.active));
        const pages = [await openPage(), await openPage()];
        const sent = [1, 2].map((n) => ({ ...WEEK, hunger: n, stress: n }));
        const answers = await Promise.all(pages.map((save, n) => save(sent[n])));
        expect([...answers].sort()).toEqual(["CHECKIN_WEEK_CHANGED", "accepted"]);
        expect(await weekOf("active", weekStart)).toMatchObject([sent[answers.indexOf("accepted")]]);
      }
    });

    it("for a relationship that is not their Active one is refused, always in the same words", async () => {
      await answer(weekStart, "Sent");
      const before = await stored();
      const others = {
        "their own Ended one": relationship.ended,
        "their own invite": relationship.invited,
        "another client of the same coach": relationship.sibling,
        "another person's": relationship.other,
        "an invite without a client": relationship.open,
        "one that does not exist": world.unknown,
      };
      const bodies = new Set<string>();
      for (const [whose, relationshipId] of Object.entries(others)) {
        // Whatever else would be wrong, or right, about the save.
        for (const more of [{}, { updatedAt: null }, { updatedAt: past }, { weekStart: today }]) {
          const input = { weekStart, ...WEEK, ...more, relationshipId };
          const { status, body } = await post("client", "checkin.saveWeek", input);
          expect({ whose, more, status }).toEqual({ whose, more, status: 404 });
          bodies.add(body);
        }
      }
      expect(bodies.size).toBe(1);
      // A coach is the client of nobody here, so their own client's id opens nothing.
      const { relationshipId } = await mine.week({ date: weekStart, today });
      expect(relationshipId).toBe(relationship.active);
      for (const name of ["coachActive", "sibling", "formerClient", "solo"] as const) {
        const saved = as(name).checkin.saveWeek({ weekStart, ...WEEK, relationshipId });
        expect({ name, answer: await refusal(saved) }).toEqual({
          name,
          answer: "RELATIONSHIP_NOT_FOUND",
        });
      }
      expect(await stored()).toEqual(before);
    });

    it("from before the start of the relationship that it names is refused", async () => {
      await at("2026-08-05T12:00:00Z", { startDate: "2026-08-03" });
      const before = await stored();
      const input = { weekStart: "2026-07-27", ...WEEK, relationshipId: relationship.active };
      expect(await refusal(mine.saveWeek({ ...input, updatedAt: null }))).toBe(
        "CHECKIN_WEEK_NOT_OPEN"
      );
      expect(await stored()).toEqual(before);
    });

    it("needs every score the first time, whatever another coach was sent", async () => {
      await answer(weekStart, "To another coach", "ended");
      const before = await stored();
      for (const missing of Object.keys(SCORES)) {
        const some = { ...WEEK, [missing]: undefined };
        expect({ missing, answer: await refusal(mine.saveWeek({ weekStart, ...some })) }).toEqual({
          missing,
          answer: "CHECKIN_WEEK_INCOMPLETE",
        });
      }
      expect(await refusal(mine.saveWeek({ weekStart, summary: "Only a note" }))).toBe(
        "CHECKIN_WEEK_INCOMPLETE"
      );
      expect(await stored()).toEqual(before);
      await mine.saveWeek({ weekStart, ...SCORES });
      expect(await weekOf("active", weekStart)).toMatchObject([{ ...SCORES, summary: null }]);
    });

    it("keeps each change when several devices correct it at once", async () => {
      await mine.saveWeek({ weekStart, ...WEEK });
      for (let round = 0; round < ROUNDS; round++) {
        const hunger = round % 11;
        await Promise.all([
          mine.saveWeek({ weekStart, hunger }),
          mine.saveWeek({ weekStart, energy: 10 - hunger }),
          mine.saveWeek({ weekStart, summary: `Note ${round}` }),
        ]);
        expect(await weekOf("active", weekStart)).toMatchObject([
          { ...WEEK, hunger, energy: 10 - hunger, summary: `Note ${round}` },
        ]);
      }
    });

    it("is stored for one relationship, and changes nothing else", async () => {
      const others = async () => {
        const { days, weeks } = await stored();
        return { days, weeks: weeks.filter((row) => row.weekStart !== weekStart) };
      };
      const before = await others();
      expect(await mine.saveWeek({ weekStart, ...WEEK, summary: "  Invented week\n" })).toEqual({
        ok: true,
      });
      expect(await weekOf("active", weekStart)).toMatchObject([WEEK]);
      const corrected = { ...WEEK, hunger: 0, drive: 10, summary: null };
      await mine.saveWeek({ weekStart, ...corrected, summary: "  " });
      expect(await weekOf("active", weekStart)).toMatchObject([corrected]);
      // Their other relationships have the same Coaching weeks in this test.
      expect((await stored()).weeks.filter((row) => row.weekStart === weekStart)).toHaveLength(1);
      expect(await others()).toEqual(before);
      expect((await mine.week({ date: weekStart, today })).checkin).toEqual({
        ...corrected,
        updatedAt: expect.any(Date),
      });
    });

    it("saved several times at once leaves one row, from one of the saves", async () => {
      const scores = [1, 2, 3, 4];
      await Promise.all(
        scores.map((n) => mine.saveWeek({ weekStart, ...WEEK, hunger: n, stress: n }))
      );
      const rows = await weekOf("active", weekStart);
      expect(rows).toHaveLength(1);
      expect(scores).toContain(rows[0].hunger);
      expect(rows[0].stress).toBe(rows[0].hunger);
    });

    it("of a client whose relationship ends first is refused and writes nothing", async () => {
      const before = await stored();
      const save = () => mine.saveWeek({ weekStart, ...WEEK });
      expect(await endDuring(save)).toBe("RELATIONSHIP_NOT_FOUND");
      expect(await stored()).toEqual(before);
    });

    it.each(["solo", "formerClient", "returningClient", "coachActive"] as const)(
      "is not taken from someone without an Active coach: %s",
      async (name) => {
        const before = await stored();
        expect(await refusal(as(name).checkin.saveWeek({ weekStart, ...WEEK }))).toBe(
          "RELATIONSHIP_NOT_FOUND"
        );
        expect(await stored()).toEqual(before);
      }
    );

    it.each([
      // The last day of the week of 27 July, on every device.
      ["2026-08-02T12:00:00Z", ["2026-07-20", "2026-07-27"], ["2026-07-13", "2026-08-03"]],
      // Monday in Lisbon. In São Paulo it is still Sunday, so the server is as wide.
      ["2026-08-02T23:30:00Z", ["2026-07-20", "2026-07-27"], ["2026-07-13", "2026-08-03"]],
      ["2026-08-05T12:00:00Z", ["2026-07-27"], ["2026-07-20", "2026-08-03", "2026-08-10"]],
      // Not the first day of a week.
      ["2026-08-05T12:00:00Z", [], ["2026-07-26", "2026-07-28", "2026-08-02"]],
    ])("can be saved at %s for %s and not for %s", async (now, open, closed) => {
      await at(now);
      const save = (weekStart: string) => refusal(mine.saveWeek({ weekStart, ...WEEK }));
      for (const weekStart of open) {
        expect({ weekStart, answer: await save(weekStart) }).toEqual({
          weekStart,
          answer: "accepted",
        });
        expect(await weekOf("active", weekStart)).toMatchObject([WEEK]);
      }
      const before = await stored();
      for (const weekStart of closed) {
        expect({ weekStart, answer: await save(weekStart) }).toEqual({
          weekStart,
          answer: "CHECKIN_WEEK_NOT_OPEN",
        });
      }
      expect(await stored()).toEqual(before);
    });

    it("that ended before the start is refused, and one that reaches it is not", async () => {
      const save = () => refusal(mine.saveWeek({ weekStart: "2026-07-27", ...WEEK }));
      await at("2026-08-05T12:00:00Z", { startDate: "2026-08-03" });
      expect(await save()).toBe("CHECKIN_WEEK_NOT_OPEN");
      expect(await weekOf("active", "2026-07-27")).toEqual([]);
      await at("2026-08-05T12:00:00Z", { startDate: "2026-08-02" });
      expect(await save()).toBe("accepted");
    });

    it("that the form names can always be saved", async () => {
      // Every hour of nine days across the end of daylight saving, on three devices.
      for (let hour = 0; hour < 216; hour += 5) {
        const now = new Date(Date.parse("2026-10-20T00:30:00Z") + hour * 3_600_000);
        await at(now.toISOString());
        for (const timeZone of ["Pacific/Kiritimati", "Europe/Lisbon", "Pacific/Pago_Pago"]) {
          const today = new Intl.DateTimeFormat("sv-SE", { timeZone }).format(now);
          const { report, openDays } = await mine.week({ date: today, today });
          const { weekStart } = report!;
          expect({ now, timeZone, answer: await refusal(mine.saveWeek({ weekStart, ...WEEK })) })
            .toEqual({ now, timeZone, answer: "accepted" });
          for (const date of [openDays.from, openDays.to]) {
            expect({ now, date, answer: await refusal(mine.saveDay({ date, values: DAY })) })
              .toEqual({ now, date, answer: "accepted" });
          }
        }
      }
    });
  });

  describe("the client's week", () => {
    it("holds their days, their answers, the targets and the numbers", async () => {
      await at("2026-08-05T12:00:00Z");
      const changedAt = new Date("2026-08-04T09:00:00Z");
      await logDays("client", {
        "2026-07-26": { weightKg: 90 },
        "2026-07-27": { weightKg: 80.5 },
        "2026-08-02": { weightKg: 80.25, steps: 100 },
        "2026-08-03": DAY,
        "2026-08-10": { steps: 1 },
      });
      await answer("2026-07-27", "Invented week", "active", changedAt);
      await answer("2026-08-03", "Invented answer");
      const values = {
        ...NO_TARGETS,
        steps: 9000,
        caloriesKcal: 2200,
        sleepHours: 7,
        cardioMinutesWeek: 26,
      };
      await db.delete(dailyTargets).where(eq(dailyTargets.relationshipId, relationship.active));
      await setTargets({ "2026-07-06": { steps: 1 }, "2026-08-03": values });
      const day = (localDate: string, values: object) => ({ localDate, ...NO_DAY, ...values });
      const average = (average: number) => ({ average, days: 1 });
      // The whole answer, so a field that appears fails the test.
      expect(await mine.week({ date: "2026-08-05", today: "2026-08-05" })).toEqual({
        weekStart: "2026-08-03",
        days: [day("2026-08-03", DAY)],
        checkin: { ...SCORES, summary: "Invented answer", updatedAt: past },
        targets: values,
        summary: {
          averages: {
            weightKg: average(81.35),
            caloriesKcal: average(2100),
            proteinG: average(130),
            carbsG: average(210),
            fatG: average(65),
            sleepHours: average(7.5),
            steps: average(9000),
          },
          // From 80.375.
          weightChangeKg: 0.98,
          cardioMinutes: { total: 25, days: 1 },
          workouts: 0,
          fromTarget: {
            caloriesKcal: -100,
            proteinG: null,
            carbsG: null,
            fatG: null,
            sleepHours: 0.5,
          },
          met: { steps: null, cardio: false, workouts: null },
        },
        ended: false,
        changedAt: past,
        relationshipId: relationship.active,
        reviewed: false,
        sharedFrom: "2026-07-01",
        today: "2026-08-05",
        openDays: { from: "2026-07-27", to: "2026-08-05" },
        report: {
          weekStart: "2026-07-27",
          checkin: { ...SCORES, summary: "Invented week", updatedAt: changedAt },
        },
      });
      const last = await mine.week({ date: "2026-07-27", today: "2026-08-05" });
      expect(last).toMatchObject({ changedAt, ended: true });
    });

    // The device is a day ahead of Lisbon, or a day behind it. Only Lisbon counts.
    it.each([
      ["2026-08-09T22:59:00Z", "2026-08-10", false],
      ["2026-08-09T23:00:00Z", "2026-08-09", true],
    ])("has a verdict on steps once it ends in the time zone of the coaching: %s", async (now, device, ended) => {
      await at(now);
      await db.delete(dailyTargets).where(eq(dailyTargets.relationshipId, relationship.active));
      await setTargets({ "2026-07-06": { steps: 9000 } });
      await logDays("client", { "2026-08-03": { steps: 12_000 } });
      const own = await mine.week({ date: "2026-08-03", today: device });
      const coach = as("coachActive").coach.reviews;
      const { week: theirs } = await coach.week({ clientId: person.client, date: "2026-08-03" });
      for (const week of [own, theirs]) {
        expect(week.ended).toBe(ended);
        expect(week.summary.met.steps).toBe(ended ? true : null);
      }
      expect(own.today).toBe(device);
    });

    it("without a check-in is empty, whoever else has one", async () => {
      // Everyone but this client has days in the week before the start.
      const early = addDays(START_DATE, -7);
      expect((await stored()).days.filter((row) => row.localDate === early)).toHaveLength(10);
      const week = await as("otherClient").checkin.week({ date: early, today });
      expect(week).toMatchObject({ days: [], checkin: null, changedAt: null });
      expect(week.summary.averages.steps).toEqual({ average: null, days: 0 });
      expect(week.summary.workouts).toBe(0);
    });

    it("is judged by the targets of its first day, also after they changed", async () => {
      await at("2026-08-12T12:00:00Z");
      await db.delete(dailyTargets).where(eq(dailyTargets.relationshipId, relationship.active));
      await logDays("client", { "2026-07-28": { steps: 8000 }, "2026-08-04": { steps: 8000 } });
      await setTargets({
        "2026-07-06": { steps: 8000 },
        "2026-08-03": { steps: 9000 },
        "2026-08-10": { steps: 1 },
      });
      const judged = async (date: string) => {
        const { targets, summary } = await mine.week({ date, today: "2026-08-12" });
        return [targets?.steps, summary.met.steps];
      };
      expect(await judged("2026-07-28")).toEqual([8000, true]);
      expect(await judged("2026-08-04")).toEqual([9000, false]);
      expect(await judged("2026-08-12")).toEqual([1, null]);
      expect(await judged("2026-07-01")).toEqual([undefined, null]);
    });

    it("holds the weekly answers from the week of the start on", async () => {
      // The start is a Thursday.
      await at("2026-08-12T12:00:00Z", { startDate: "2026-07-30" });
      await answer("2026-07-20", "Before the start");
      await answer("2026-07-27", "The week of the start");
      const sent = async (date: string) =>
        (await mine.week({ date, today: "2026-08-12" })).checkin?.summary;
      expect(await sent("2026-07-20")).toBeUndefined();
      expect(await sent("2026-07-27")).toBe("The week of the start");
    });

    it("has no verdict on a total when the coaching started inside it", async () => {
      await db.delete(dailyTargets).where(eq(dailyTargets.relationshipId, relationship.active));
      await setTargets({ "2026-07-06": { steps: 10, cardioMinutesWeek: 10, workoutsWeek: 0 } });
      await logDays("client", { "2026-07-31": { steps: 10, cardioMinutes: 10 } });
      const met = async (startDate: string) => {
        await at("2026-08-05T12:00:00Z", { startDate });
        const { summary } = await mine.week({ date: "2026-07-31", today: "2026-08-05" });
        return summary.met;
      };
      expect(await met("2026-07-28")).toEqual({ steps: true, cardio: null, workouts: null });
      expect(await met("2026-07-27")).toEqual({ steps: true, cardio: true, workouts: true });
    });

    describe("counts the workouts", () => {
      const train = (rows: [time: string, status: "Active" | "Completed" | "Partial" | "Discarded"][]) =>
        db.insert(workoutSessions).values(
          rows.map(([time, status]) => ({
            userId: person.client,
            templateId: world.athleteIds.client.templateId,
            templateName: "Invented",
            startTime: new Date(time),
            status,
          }))
        );
      const count = async (date: string) =>
        (await mine.week({ date, today: date })).summary.workouts;

      it("that were completed, in full or in part", async () => {
        await at("2026-08-05T12:00:00Z");
        await train([
          ["2026-08-04T10:00:00Z", "Completed"],
          ["2026-08-04T12:00:00Z", "Partial"],
          ["2026-08-04T14:00:00Z", "Discarded"],
          ["2026-08-04T16:00:00Z", "Active"],
        ]);
        expect(await count("2026-08-05")).toBe(2);
      });

      it("by the date where the client is, in a week with an hour more", async () => {
        await at("2026-10-28T12:00:00Z");
        // The week of 19 October starts at 23:00 on Sunday in UTC and ends at midnight.
        await train([
          ["2026-10-18T22:59:00Z", "Completed"],
          ["2026-10-18T23:00:00Z", "Completed"],
          ["2026-10-25T23:59:00Z", "Completed"],
          ["2026-10-26T00:00:00Z", "Completed"],
        ]);
        expect([
          await count("2026-10-12"),
          await count("2026-10-19"),
          await count("2026-10-26"),
        ]).toEqual([1, 2, 1]);
      });

      it.each([
        ["Pacific/Kiritimati", 14],
        ["Pacific/Pago_Pago", -11],
      ])("that the training log lists for the same week in %s", async (timeZone, ahead) => {
        // The start is a Thursday, and each week starts on a Monday.
        await at("2026-08-12T12:00:00Z", { startDate: "2026-07-30", timeZone });
        const midnight = (date: string, minutes = 0) =>
          new Date(Date.parse(date) + (minutes - ahead * 60) * 60_000).toISOString();
        await train([
          [midnight("2026-07-30", -1), "Completed"],
          [midnight("2026-07-30"), "Completed"],
          [midnight("2026-08-03", -1), "Partial"],
          [midnight("2026-08-03"), "Completed"],
          [midnight("2026-08-05"), "Discarded"],
          [midnight("2026-08-06"), "Active"],
          [midnight("2026-08-08"), "Partial"],
          [midnight("2026-08-10", -1), "Completed"],
          [midnight("2026-08-10"), "Completed"],
        ]);
        const { coach } = as("coachActive");
        const clientId = person.client;
        const log = await coach.training.log({ clientId, until: null });
        const weeks = ["2026-07-27", "2026-08-03", "2026-08-10"];
        const listed = weeks.map(
          (week) => log.workouts.filter(({ weekStart }) => weekStart === week).length
        );
        const counted: number[] = [];
        for (const date of weeks) {
          counted.push((await coach.reviews.week({ clientId, date })).week.summary.workouts);
        }
        expect(counted).toEqual([2, 3, 1]);
        expect(listed).toEqual(counted);
        expect(await Promise.all(weeks.map(count))).toEqual(counted);
      });

      it("from the start on, which the client sees too", async () => {
        await at("2026-08-05T12:00:00Z", { startDate: "2026-07-30" });
        await train([
          ["2026-07-29T22:59:00Z", "Completed"],
          ["2026-07-29T23:00:00Z", "Completed"],
        ]);
        expect(await count("2026-07-29")).toBe(1);
        expect(await count("2026-07-22")).toBe(0);
      });
    });

    describe("names the week to report", () => {
      const report = async (today: string) =>
        (await mine.week({ date: today, today })).report;

      it.each([
        ["2026-08-01T12:00:00Z", "2026-08-01", "2026-07-20"],
        // The last day of a week: the one before stays until it is sent.
        ["2026-08-02T12:00:00Z", "2026-08-02", "2026-07-20"],
        // One moment, three devices. In São Paulo it is still the last day.
        ["2026-08-02T23:30:00Z", "2026-08-02", "2026-07-20"],
        ["2026-08-02T23:30:00Z", "2026-08-03", "2026-07-27"],
        ["2026-08-03T12:00:00Z", "2026-08-03", "2026-07-27"],
        ["2026-08-09T12:00:00Z", "2026-08-09", "2026-07-27"],
        ["2026-08-10T12:00:00Z", "2026-08-10", "2026-08-03"],
      ])("at %s on a device that says %s: %s", async (now, today, weekStart) => {
        await at(now);
        expect(await report(today)).toEqual({ weekStart, checkin: null });
      });

      it("and moves on once the earlier one is sent", async () => {
        await at("2026-08-02T12:00:00Z");
        await answer("2026-07-20", "Sent");
        expect(await report("2026-08-02")).toEqual({ weekStart: "2026-07-27", checkin: null });
        await answer("2026-07-27", "Sent too");
        expect(await report("2026-08-02")).toEqual({
          weekStart: "2026-07-27",
          checkin: { ...SCORES, summary: "Sent too", updatedAt: past },
        });
      });

      it("whatever was sent to another coach about the same week", async () => {
        await at("2026-08-05T12:00:00Z");
        await answer("2026-07-27", "To another coach", "ended");
        expect(await report("2026-08-05")).toEqual({ weekStart: "2026-07-27", checkin: null });
      });

      it("not before one has ended that reaches the start", async () => {
        await at("2026-08-01T12:00:00Z", { startDate: "2026-07-28" });
        expect(await report("2026-08-01")).toBeNull();
        // The week before it did not reach the start, so it does not come first.
        await at("2026-08-02T12:00:00Z", { startDate: "2026-07-28" });
        expect(await report("2026-08-02")).toEqual({ weekStart: "2026-07-27", checkin: null });
      });
    });

    it.each([
      ["2026-08-04", "2026-08-04"],
      ["2026-08-05", "2026-08-05"],
      ["2026-08-06", "2026-08-06"],
      // Nowhere on earth. The date in Lisbon is taken instead.
      ["2026-08-07", "2026-08-05"],
      ["2026-08-03", "2026-08-05"],
      ["2020-01-01", "2026-08-05"],
    ])("offers the days up to today on a device that says %s: %s", async (device, today) => {
      await at("2026-08-05T12:00:00Z");
      expect(await mine.week({ date: "2026-08-05", today: device })).toMatchObject({
        today,
        openDays: { from: "2026-07-27", to: today },
      });
    });
  });

  it("offers the client the days from before the start too", async () => {
    await at("2026-08-05T12:00:00Z", { startDate: "2026-08-04" });
    const { openDays, sharedFrom } = await mine.week({ date: "2026-08-05", today: "2026-08-05" });
    expect({ openDays, sharedFrom }).toEqual({
      openDays: { from: "2026-07-27", to: "2026-08-05" },
      sharedFrom: "2026-08-04",
    });
  });

  describe("the coach's week", () => {
    const clientId = person.client;
    const coachWeek = async (date: string | null, name: Person = "coachActive") =>
      (await as(name).coach.reviews.week({ clientId, date })).week;

    it("has the client's numbers, and nothing from before the start", async () => {
      // The start is a Thursday.
      await at("2026-08-05T12:00:00Z", { startDate: "2026-07-30" });
      await db.delete(dailyTargets).where(eq(dailyTargets.relationshipId, relationship.active));
      await setTargets({ "2026-07-06": { steps: 5000 } });
      await answer("2026-07-20", "Before the start");
      await answer("2026-07-27", "The week of the start");
      await logDays("client", {
        "2026-07-22": { weightKg: 95, steps: 1 },
        "2026-07-29": { weightKg: 90, steps: 1, cardioMinutes: 500 },
        "2026-07-30": { weightKg: 80, steps: 6000, cardioMinutes: 20 },
        "2026-08-04": { weightKg: 79 },
      });
      const own = (date: string) => mine.week({ date, today: "2026-08-05" });
      const datesOf = ({ days }: { days: { localDate: string }[] }) =>
        days.map(({ localDate }) => localDate);

      const [coach, client] = [await coachWeek("2026-08-02"), await own("2026-08-02")];
      expect(datesOf(coach)).toEqual(["2026-07-30"]);
      expect(datesOf(client)).toEqual(["2026-07-29", "2026-07-30"]);
      expect(coach.summary).toMatchObject({
        averages: { weightKg: { average: 80, days: 1 }, steps: { average: 6000, days: 1 } },
        weightChangeKg: null,
        cardioMinutes: { total: 20, days: 1 },
        met: { steps: true },
      });
      // The client's answer is the coach's, with their own days and what their form needs.
      const same = ClientWeekOutput.parse(client);
      expect(coach).toEqual({ ...same, days: [client.days[1]] });
      expect(coach.checkin?.summary).toBe("The week of the start");

      expect((await coachWeek("2026-08-03")).summary.weightChangeKg).toBe(-1);
      expect(await refusal(coachWeek("2026-07-22"))).toBe("WEEK_NOT_THEIRS");
      expect((await own("2026-07-22")).summary.averages.weightKg).toEqual({ average: null, days: 0 });
    });

    // The weight change of this week looks back at the week of the start.
    it("does not say that a day from before the start was saved later", async () => {
      await at("2026-08-12T12:00:00Z", { startDate: "2026-07-30" });
      await logDays("client", { "2026-07-29": { steps: 1 }, "2026-08-04": { steps: 2 } });
      await db
        .update(dailyCheckins)
        .set({ updatedAt: new Date("2026-08-12T11:00:00Z") })
        .where(eq(dailyCheckins.localDate, "2026-07-29"));
      expect((await coachWeek("2026-08-04")).changedAt).toEqual(past);
      expect((await coachWeek("2026-07-30")).changedAt).toBeNull();
    });

    // The clocks go back on 25 October, and the start is a Thursday.
    it("read together with other weeks is the week that either of them reads alone", async () => {
      const [first, last] = ["2026-10-05", "2026-11-09"];
      await at("2026-11-11T12:00:00Z", { startDate: "2026-10-08" });
      await db.delete(dailyTargets).where(eq(dailyTargets.relationshipId, relationship.active));
      await setTargets({
        "2026-10-05": { steps: 5000, caloriesKcal: 2000, workoutsWeek: 1 },
        "2026-10-26": { steps: 9000, cardioMinutesWeek: 60 },
      });
      const dates = Array.from({ length: 19 }, (_, n) => addDays("2026-10-01", 2 * n));
      await logDays(
        "client",
        Object.fromEntries(
          dates.map((date, n) => [
            date,
            { weightKg: 80 - n / 10, steps: 4000 + 500 * n, caloriesKcal: 1900 + 10 * n, cardioMinutes: 30 },
          ])
        )
      );
      for (const weekStart of ["2026-10-05", "2026-10-19", "2026-11-02"]) {
        await answer(weekStart, `Sent about ${weekStart}`);
      }
      await db.insert(workoutSessions).values(
        // On both sides of the start, and of midnight in Lisbon between two weeks.
        ["2026-10-07T22:59", "2026-10-07T23:00", "2026-10-25T23:59", "2026-10-26T00:00"].map(
          (time) => ({
            userId: person.client,
            templateId: world.athleteIds.client.templateId,
            templateName: "Invented",
            startTime: new Date(`${time}:00Z`),
            status: "Completed" as const,
          })
        )
      );
      const coach = (await findCoach(db, person.coachActive))!;
      const subject = (await findSubject(db, coach, clientIdInput.parse(clientId)))!;
      const together = await readWeeks(db, subject, { first, last }, new Date());
      expect(together.map(({ weekStart }) => weekStart)).toEqual(
        [0, 7, 14, 21, 28, 35].map((days) => addDays(first, days))
      );
      expect(together.map(({ summary }) => summary.workouts)).toEqual([1, 0, 1, 1, 0, 0]);
      expect(together.map(({ ended }) => ended)).toEqual([true, true, true, true, true, false]);
      for (const week of together) {
        const alone = await coachWeek(week.weekStart);
        expect(ClientWeekOutput.parse(week)).toEqual(alone);
        const own = await mine.week({ date: week.weekStart, today: "2026-11-11" });
        // The client's own list has their days from before the start too.
        expect(ClientWeekOutput.parse({ ...own, days: week.days })).toEqual(alone);
      }
    });

    it.each([
      // One moment, on both sides of a Check-in day.
      ["Europe/Lisbon", "2026-08-03"],
      ["America/Sao_Paulo", "2026-07-27"],
    ])("without a date is the current one where the client is: %s", async (timeZone, week) => {
      await at("2026-08-03T01:00:00Z", { timeZone });
      expect((await coachWeek(null)).weekStart).toBe(week);
    });

    it("of a client who came back starts at the new date", async () => {
      const coach = as("coachActive").coach;
      const startDate = addDays(START_DATE, 7);
      const before = await coachWeek(START_DATE);
      expect(before.days).toHaveLength(1);
      expect(before.checkin).not.toBeNull();
      await coach.clients.end({ clientId });
      expect(await refusal(coachWeek(START_DATE))).toBe("CLIENT_NOT_FOUND");
      const { token } = await coach.invites.reinvite({
        relationshipId: relationship.active,
        startDate,
      });
      expect(await refusal(coachWeek(START_DATE))).toBe("CLIENT_NOT_FOUND");
      await as("client").coaching.invite.accept({
        token,
        consentVersion: CONSENT_VERSION,
        startDate,
        checkinWeekday: checkinWeekday("active"),
        locale: "pt-PT",
        timeZone: "Europe/Lisbon",
      });
      expect(await refusal(coachWeek(START_DATE))).toBe("WEEK_NOT_THEIRS");
      expect(await coachWeek(startDate)).toMatchObject({ days: [], checkin: null });
    });

    it("of another coach has the days from their start, and no answer to the first", async () => {
      const startDate = addDays(START_DATE, 1);
      const later = { weightKg: 77 };
      await logDays("client", { [startDate]: later });
      // Both relationships now have the same Coaching weeks, with an answer in the first.
      const weekday = checkinWeekday("active");
      await db
        .update(coachingRelationships)
        .set({ startDate, checkinWeekday: weekday })
        .where(eq(coachingRelationships.id, relationship.invited));
      await db
        .delete(weeklyCheckins)
        .where(eq(weeklyCheckins.relationshipId, relationship.invited));
      expect((await coachWeek(startDate)).checkin).not.toBeNull();
      await as("coachActive").coach.clients.end({ clientId });
      await as("client").coaching.invite.accept({
        token: world.token("invited"),
        consentVersion: CONSENT_VERSION,
        startDate,
        checkinWeekday: weekday,
        locale: "pt-PT",
        timeZone: "Europe/Lisbon",
      });
      expect(await refusal(coachWeek(startDate))).toBe("CLIENT_NOT_FOUND");
      const week = await coachWeek(startDate, "coachInvited");
      expect(week.days).toEqual([{ localDate: startDate, ...NO_DAY, ...later }]);
      expect(week.checkin).toBeNull();
      expect((await mine.week({ date: startDate, today })).checkin).toBeNull();
    });
  });

  it("saves, targets, an end and an accept at the same time never wait in a circle", async () => {
    const clientId = person.client;
    const coach = as("coachActive").coach.clients;
    const weekStart = addDays(currentWeek("active"), -7);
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
      const actions = [
        () => count("day", mine.saveDay({ date: today, values: { steps: round } })),
        () => count("week", mine.saveWeek({ weekStart, ...WEEK })),
        () =>
          count(
            "targets",
            coach.setTargets({
              clientId,
              effectiveFrom: currentWeek("active"),
              values: { ...NO_TARGETS, steps: round },
            })
          ),
        () => count("end", coach.end({ clientId })),
        () => count("accept", acceptOther()),
        () => count("day", mine.saveDay({ date: today, values: { weightKg: 80 } })),
        () => count("read", mine.week({ date: today, today })),
      ];
      // Another one goes first in each round.
      const from = round % actions.length;
      await Promise.all(
        [...actions.slice(from), ...actions.slice(0, from)].map((action) => action())
      );
    }
    const known = Object.entries({
      // With a coach or without, today is open.
      day: ["accepted"],
      // The new coach has other Coaching weeks.
      week: ["accepted", "RELATIONSHIP_NOT_FOUND", "CHECKIN_WEEK_NOT_OPEN"],
      targets: ["accepted", "CLIENT_NOT_FOUND"],
      end: ["accepted"],
      accept: ["accepted"],
      read: ["accepted", "RELATIONSHIP_NOT_FOUND"],
    }).flatMap(([name, all]) => all.map((answer) => `${name}: ${answer}`));
    expect(Object.keys(answers).filter((answer) => !known.includes(answer))).toEqual([]);
  });

  describe("a value the tables cannot hold", () => {
    it("is refused before a write is sent", async () => {
      const statements = spyOnStatements();
      const written = () => statements().filter(isWrite).length;
      const save = async (values: unknown) =>
        (await post("client", "checkin.saveDay", { date: today, values })).status;
      for (const [field, limit] of Object.entries(DAY_LIMITS)) {
        const { inside, outside } = edgesOf(limit);
        for (const value of inside) {
          const before = written();
          expect({ field, value, status: await save({ ...DAY, [field]: value }) }).toEqual({
            field,
            value,
            status: 200,
          });
          expect(await dayOf("client", today)).toMatchObject({ [field]: value });
          expect(written()).toBe(before + 1);
        }
        const before = { rows: await stored(), written: written() };
        const between = limit.min + 0.5 / 10 ** limit.decimals;
        for (const value of [...outside, between, "1", true]) {
          expect({ field, value, status: await save({ ...DAY, [field]: value }) }).toEqual({
            field,
            value,
            status: 400,
          });
        }
        expect({ rows: await stored(), written: written() }).toEqual(before);
      }
    });

    it("in a week is refused before a write is sent", async () => {
      await at("2026-08-05T12:00:00Z");
      const statements = spyOnStatements();
      const written = () => statements().filter(isWrite).length;
      const week = { weekStart: "2026-07-27", ...WEEK };
      const save = async (more: object) =>
        (await post("client", "checkin.saveWeek", { ...week, ...more })).status;
      for (const [field, limit] of Object.entries({
        ...SCORE_LIMITS,
        summary: WEEKLY_NOTE_LIMIT,
      })) {
        const { inside, outside } = edgesOf(limit);
        for (const value of inside) {
          const before = written();
          expect({ field, value, status: await save({ [field]: value }) }).toEqual({
            field,
            value,
            status: 200,
          });
          const { checkin } = await mine.week({ date: "2026-07-27", today: "2026-08-05" });
          expect(checkin).toEqual({ ...WEEK, [field]: value, updatedAt: new Date() });
          expect(written()).toBe(before + 1);
        }
        const before = { rows: await stored(), written: written() };
        // The table takes a week without a score. The input does not.
        const more = field === "summary" ? ["a\0b", 1] : [null, 0.5, "1"];
        for (const value of [...outside, ...more]) {
          expect({ field, value, status: await save({ [field]: value }) }).toEqual({
            field,
            value,
            status: 400,
          });
        }
        expect({ rows: await stored(), written: written() }).toEqual(before);
      }
      for (const more of [
        { notes: "x" },
        { relationshipId: "x" },
        { relationshipId: null },
        { updatedAt: "yesterday" },
        { weekStart: "1999-12-27" },
        { weekStart: "2101-01-03" },
        { weekStart: null },
      ]) {
        expect({ more, status: await save(more) }).toEqual({ more, status: 400 });
      }
      const nothing = await post("client", "checkin.saveWeek", { weekStart: week.weekStart });
      expect(nothing.status).toBe(400);
    });

    it.each([
      ["a field nobody listed", { date: today, values: { ...DAY, notes: "x" } }],
      ["a field in the wrong place", { date: today, values: DAY, steps: 1 }],
      ["someone else's id", { date: today, values: DAY, userId: "x" }],
      ["no value", { date: today, values: {} }],
      ["no values at all", { date: today }],
      ["no date", { values: DAY }],
      ["a date that does not exist", { date: "2027-02-30", values: DAY }],
      ["a date with a time", { date: `${today}T00:00:00Z`, values: DAY }],
      ["a date before the limit", { date: "1999-12-31", values: DAY }],
      ["a date after the limit", { date: "2101-01-01", values: DAY }],
    ])("nor is %s taken", async (_, input) => {
      const statements = spyOnStatements();
      expect((await post("client", "checkin.saveDay", input)).status).toBe(400);
      expect(statements().filter(isWrite)).toEqual([]);
    });
  });

  describe("the log", () => {
    const SECRET = "Invented secret answer";
    const secret = { date: today, values: DAY };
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
    const HEALTH = /Invented|81\.35|2100|9000/;
    const weekStart = addDays(currentWeek("active"), -7);
    const week = { weekStart, ...SCORES, summary: SECRET };

    it("holds nothing about a refused request, nor does the answer hold the text", async () => {
      const logged = spyOnLog();
      const day = (values: object) => ({ date: today, values: { ...DAY, ...values } });
      const answers = [
        await post("client", "checkin.saveDay", day({ steps: -1 })),
        await post("client", "checkin.saveDay", day({ weightKg: SECRET })),
        await post("client", "checkin.saveDay", day({ extra: SECRET })),
        await post("client", "checkin.saveDay", { ...secret, date: "2026-01-01" }),
        await post("formerClient", "checkin.saveDay", { ...secret, date: "2026-01-01" }),
        await post("client", "checkin.saveWeek", { ...week, stress: 11 }),
        await post("client", "checkin.saveWeek", { ...week, summary: SECRET.repeat(300) }),
        await post("client", "checkin.saveWeek", { ...week, summary: `${SECRET}\0` }),
        await post("client", "checkin.saveWeek", { ...week, weekStart: today }),
        await post("formerClient", "checkin.saveWeek", week),
      ];
      expect(answers.map(({ status }) => status)).toEqual([
        400, 400, 400, 409, 409, 400, 400, 400, 409, 404,
      ]);
      expect(answers.map(({ body }) => body).join()).not.toMatch(HEALTH);
      expect(logged()).toEqual([]);
    });

    it("holds the statement of a failed query without its values", async () => {
      await mine.saveDay({ date: today, values: { steps: 1 } });
      await mine.saveWeek({ ...week, summary: null });
      const other = await pool.connect();
      const logged = spyOnLog();
      try {
        const { rows } = await other.query("select pg_backend_pid() as pid");
        const fail = async (path: string, input: object) => {
          const answer = post("client", path, input);
          await failBlockedBy(pool, rows[0].pid);
          return answer;
        };
        await other.query("begin");
        await other.query("select 1 from daily_checkins where user_id = $1 for update", [
          person.client,
        ]);
        await other.query("select 1 from weekly_checkins where relationship_id = $1 for update", [
          relationship.active,
        ]);
        const answers = [
          await fail("checkin.saveDay", secret),
          await fail("checkin.saveWeek", week),
        ];
        expect(answers.map(({ status }) => status)).toEqual([500, 500]);
        expect(answers.map(({ body }) => body).join()).not.toMatch(HEALTH);
      } finally {
        other.release(true);
      }
      const lines = logged();
      expect(lines).toHaveLength(2);
      expect(lines[0]).toMatch(/57P01/);
      expect(lines[0]).toContain('insert into "daily_checkins"');
      expect(lines[1]).toMatch(/57P01/);
      expect(lines[1]).toContain('insert into "weekly_checkins"');
      expect(lines.join()).not.toMatch(HEALTH);
    });

    // Postgres can log a statement that takes 10 seconds, with its values.
    it("holds nothing about a save that waited too long, and nothing is saved", async () => {
      await mine.saveDay({ date: today, values: { steps: 1 } });
      await mine.saveWeek({ ...week, summary: null });
      const before = await stored();
      const logged = spyOnLog();
      const other = await pool.connect();
      try {
        await other.query("begin");
        // The day waits for its own row, and the week of another client for their relationship.
        await other.query("select 1 from daily_checkins where user_id = $1 for update", [
          person.client,
        ]);
        await other.query("select 1 from coaching_relationships where id = $1 for update", [
          relationship.other,
        ]);
        const theirWeek = { ...week, weekStart: addDays(currentWeek("other"), -7) };
        const startedAt = Date.now();
        const answers = await Promise.all([
          post("client", "checkin.saveDay", secret),
          post("otherClient", "checkin.saveWeek", theirWeek),
        ]);
        const waited = Date.now() - startedAt;
        expect(answers.map(({ status }) => status)).toEqual([503, 503]);
        for (const { body } of answers) {
          expect(JSON.parse(body).error.data.domainErrorCode).toBe("WRITE_BUSY");
          expect(body).not.toMatch(HEALTH);
        }
        expect(waited).toBeGreaterThan(4_500);
        expect(waited).toBeLessThan(8_000);
      } finally {
        other.release(true);
      }
      expect(await stored()).toEqual(before);
      expect(logged()).toEqual([]);
    });

    // The input refuses this value first. Only a mistake in the code gets here.
    it("holds the name of a check that refused a row, and nothing of the row", async () => {
      const logged = spyOnLog();
      const saves = [
        Db.use((one) =>
          one.transaction(
            writeAsClient(signedInAs(person.client), (athlete) =>
              saveDay(athlete, { date: today, values: { ...DAY, sleepHours: 25 } })
            )
          )
        ),
        Db.use((one) =>
          one.transaction(
            writeAsClient(signedInAs(person.client), (athlete) => saveWeek(athlete, { ...week, stress: 11 }))
          )
        ),
      ];
      for (const save of saves) {
        const error = await runProcedure(makeAppRuntime(db), save).then(
          () => null,
          (error) => error
        );
        logServerError({ path: "x", error });
      }
      const lines = logged();
      expect(lines).toHaveLength(2);
      expect(lines[0]).toContain("daily_checkins_range_check");
      expect(lines[1]).toContain("weekly_checkins_range_check");
      expect(lines.join()).not.toMatch(HEALTH);
    });
  });
});
