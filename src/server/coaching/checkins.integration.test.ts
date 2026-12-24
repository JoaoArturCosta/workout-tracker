import { inspect } from "node:util";

import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { and, asc, eq, inArray } from "drizzle-orm";
import { Client } from "pg";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DAY_LIMITS } from "@/lib/coaching/limits";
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
import { writeAsClient } from "./access";
import { saveDay } from "./checkins";
import { edgesOf } from "./testing/edges";
import { untilBlockedBy } from "./testing/locks";
import { createWorld, START_DATE, type Person, type RelationshipName } from "./testing/world";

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
      for (const name of ["client", "sibling", "otherClient", "solo"] as const) {
        await logDays(name, days);
      }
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

    it("of a client whose relationship ends first is refused and writes nothing", async () => {
      const before = await stored();
      const save = () => mine.saveDay({ date: today, values: DAY });
      expect(await endDuring(save)).toBe("RELATIONSHIP_NOT_FOUND");
      expect(await stored()).toEqual(before);
    });

    it.each(["solo", "formerClient", "returningClient", "coachActive"] as const)(
      "is not taken from someone without an Active coach: %s",
      async (name) => {
        const before = await stored();
        const { checkin } = as(name);
        expect(await refusal(checkin.saveDay({ date: today, values: DAY }))).toBe(
          "RELATIONSHIP_NOT_FOUND"
        );
        expect(await refusal(checkin.week({ date: today, today }))).toBe(
          "RELATIONSHIP_NOT_FOUND"
        );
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

  describe("the client's week", () => {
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
      const values = { ...NO_TARGETS, steps: 9000, cardioMinutesWeek: 26 };
      await db.delete(dailyTargets).where(eq(dailyTargets.relationshipId, relationship.active));
      await setTargets({ "2026-07-06": { steps: 1 }, "2026-08-03": values });
      const day = (localDate: string, values: object) => ({ localDate, ...NO_DAY, ...values });
      const average = (average: number) => ({ average, days: 1 });
      // The whole answer, so a field that appears fails the test.
      expect(await mine.week({ date: "2026-08-05", today: "2026-08-05" })).toEqual({
        weekStart: "2026-08-03",
        days: [day("2026-08-03", DAY)],
        checkin: { ...SCORES, summary: "Invented answer" },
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
          met: { steps: true, cardio: false, workouts: null },
        },
        changedAt: past,
        sharedFrom: "2026-07-01",
        today: "2026-08-05",
        openDays: { from: "2026-07-27", to: "2026-08-05" },
        report: {
          weekStart: "2026-07-27",
          checkin: { ...SCORES, summary: "Invented week" },
        },
      });
      const last = await mine.week({ date: "2026-07-27", today: "2026-08-05" });
      expect(last.changedAt).toEqual(changedAt);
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
          checkin: { ...SCORES, summary: "Sent too" },
        });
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

    it("holds nothing about a refused request, nor does the answer hold the text", async () => {
      const logged = spyOnLog();
      const day = (values: object) => ({ date: today, values: { ...DAY, ...values } });
      const answers = [
        await post("client", "checkin.saveDay", day({ steps: -1 })),
        await post("client", "checkin.saveDay", day({ weightKg: SECRET })),
        await post("client", "checkin.saveDay", day({ extra: SECRET })),
        await post("client", "checkin.saveDay", { ...secret, date: "2026-01-01" }),
        await post("formerClient", "checkin.saveDay", secret),
      ];
      expect(answers.map(({ status }) => status)).toEqual([400, 400, 400, 409, 404]);
      expect(answers.map(({ body }) => body).join()).not.toMatch(HEALTH);
      expect(logged()).toEqual([]);
    });

    it("holds the statement of a failed query without its values", async () => {
      await mine.saveDay({ date: today, values: { steps: 1 } });
      const slow = createTestDatabase({ options: "-c lock_timeout=200" });
      const other = await pool.connect();
      const logged = spyOnLog();
      try {
        await other.query("begin");
        await other.query("select 1 from daily_checkins where user_id = $1 for update", [
          person.client,
        ]);
        const { status, body } = await post("client", "checkin.saveDay", secret, slow.db);
        expect(status).toBe(500);
        expect(body).not.toMatch(HEALTH);
      } finally {
        other.release(true);
        await slow.pool.end();
      }
      const lines = logged();
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatch(/55P03/);
      expect(lines[0]).toContain('insert into "daily_checkins"');
      expect(lines[0]).not.toMatch(HEALTH);
    });

    // The input refuses this value first. Only a mistake in the code gets here.
    it("holds the name of a check that refused a row, and nothing of the row", async () => {
      const logged = spyOnLog();
      const save = runProcedure(
        makeAppRuntime(db),
        Db.use((one) =>
          one.transaction(
            writeAsClient(signedInAs(person.client), (athlete) =>
              saveDay(athlete, { date: today, values: { ...DAY, sleepHours: 25 } })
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
      expect(lines[0]).toContain("daily_checkins_range_check");
      expect(lines[0]).not.toMatch(HEALTH);
    });
  });
});
