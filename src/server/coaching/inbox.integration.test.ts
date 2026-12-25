import { eq, inArray } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  coachingRelationships,
  dailyCheckins,
  dailyTargets,
  users,
  weeklyCheckins,
  weeklyReviews,
  workoutSessions,
} from "@/lib/db/schema";
import { appRouter } from "@/server/api/root";
import { createTestDatabase } from "@/test/db";
import { createTestContext } from "@/test/server-context";
import { createWorld, type Person, type RelationshipName } from "./testing/world";

/** Monday weeks in Lisbon. The last ended one on Monday 3 August is 27 July. */
const START = "2026-07-06";
const LAST = "2026-07-27";
const NEXT = "2026-08-03";
const MONDAY = "2026-08-03T09:00:00Z";
const WEDNESDAY = "2026-08-05T09:00:00Z";
const past = new Date("2026-06-01T10:00:00Z");
const SCORES = { adherence: 8, hunger: 4, sleepQuality: 7, energy: 6, stress: 3, drive: 9 };

describe.skipIf(!process.env.TEST_DATABASE_URL)("the review inbox", () => {
  const { db, pool } = process.env.TEST_DATABASE_URL
    ? createTestDatabase({ max: 12 })
    : ({} as ReturnType<typeof createTestDatabase>);
  const world = createWorld(db, "d2000000");
  const { person, relationship } = world;
  const as = (name: Person) =>
    appRouter.createCaller(createTestContext({ db, userId: person[name] }));
  const { coach } = as("coachActive");
  const mine = as("client").checkin;
  const clientId = person.client;
  const at = (now: string) => vi.useFakeTimers({ toFake: ["Date"], now: new Date(now) });
  const terms = (
    values: Partial<typeof coachingRelationships.$inferInsert>,
    name: "active" | "sibling" = "active"
  ) =>
    db
      .update(coachingRelationships)
      .set(values)
      .where(eq(coachingRelationships.id, relationship[name]));
  const answered = (weekStart: string, name: RelationshipName = "active") =>
    db.insert(weeklyCheckins).values({
      relationshipId: relationship[name],
      weekStart,
      ...SCORES,
      summary: null,
      updatedAt: past,
    });
  const logged = (localDate: string, steps = 1000, userId = clientId) =>
    db.insert(dailyCheckins).values({ userId, localDate, steps, updatedAt: past });
  const mark = async (weekStart: string, text = "Well done", id = clientId) => {
    const { version, review } = await coach.reviews.week({ clientId: id, date: weekStart });
    const was = review.text;
    return coach.reviews.mark({ clientId: id, weekStart, was, text, version });
  };
  const row = async (id = clientId) => {
    const own = (await coach.reviews.inbox()).filter((one) => one.clientId === id);
    expect(own).toHaveLength(1);
    return own[0];
  };
  /** Every week of the row, the newest first, as "2026-07-27 ready". */
  const weeks = async (id = clientId) => {
    const { newer, week, older } = await row(id);
    return [newer, week, ...older].flatMap((one) => (one ? `${one.weekStart} ${one.status}` : []));
  };

  beforeEach(async () => {
    await world.seed();
    await world.seedAthletes();
    const both = [relationship.active, relationship.sibling];
    const people = [person.client, person.sibling];
    await db.delete(weeklyReviews).where(inArray(weeklyReviews.relationshipId, both));
    await db.delete(weeklyCheckins).where(inArray(weeklyCheckins.relationshipId, both));
    await db.delete(dailyTargets).where(inArray(dailyTargets.relationshipId, both));
    await db.delete(dailyCheckins).where(inArray(dailyCheckins.userId, people));
    await db.delete(workoutSessions).where(inArray(workoutSessions.userId, people));
    const lisbon = {
      timeZone: "Europe/Lisbon",
      checkinWeekday: 1,
      startDate: START,
      // In the last week, so that only this one is due.
      acceptedAt: new Date("2026-07-29T10:00:00Z"),
    };
    await terms(lisbon);
    await terms(lisbon, "sibling");
    at(MONDAY);
  });
  afterEach(() => void vi.useRealTimers());
  afterAll(async () => {
    await world.clean();
    await pool.end();
  });

  it("waits for a client who can still send, and is ready once they did", async () => {
    await logged("2026-07-28");
    expect(await row()).toEqual({
      clientId,
      name: "d2000000-client-name",
      firstWeekEnds: null,
      week: {
        weekStart: LAST,
        status: "waiting",
        checkin: false,
        daysLogged: 1,
        draft: false,
        reopened: false,
      },
      older: [],
      newer: null,
    });
    await answered(LAST);
    expect((await row()).week).toMatchObject({ status: "ready", checkin: true });
    at(WEDNESDAY);
    expect(await weeks()).toEqual([`${LAST} ready`]);
  });

  it("takes no check-in of another client, or for another coach, for this one", async () => {
    await answered(LAST, "sibling");
    await answered(LAST, "ended");
    expect((await row()).week).toMatchObject({ status: "waiting", checkin: false });
    expect((await row(person.sibling)).week).toMatchObject({ status: "ready", checkin: true });
  });

  it("keeps a week that nobody marked, also when it was never sent", async () => {
    at("2026-09-08T09:00:00Z");
    expect((await weeks()).at(-1)).toBe(`${LAST} ready`);
    await mark(LAST, "");
    expect((await weeks()).at(-1)).toBe(`${NEXT} ready`);
  });

  it("waits only while the check-in of the client offers the week", async () => {
    at("2026-08-09T22:59:00Z"); // Sunday 23:59 in Lisbon.
    expect(await weeks()).toEqual([`${LAST} waiting`]);
    at("2026-08-09T23:01:00Z"); // Monday, the next Check-in day.
    expect(await weeks()).toEqual([`${NEXT} waiting`, `${LAST} ready`]);
  });

  it("is about the newest week that needs a look, and lists the others", async () => {
    at("2026-08-25T09:00:00Z"); // The weeks up to 17 August ended.
    const waiting = { weekStart: "2026-08-17", status: "waiting" };
    expect(await row()).toMatchObject({
      week: { weekStart: "2026-08-10", status: "ready" },
      older: [{ weekStart: NEXT }, { weekStart: LAST }],
      // The one that ended last is not forgotten either.
      newer: waiting,
    });
    await answered("2026-08-17");
    expect(await row()).toMatchObject({
      week: { weekStart: "2026-08-17", status: "ready" },
      older: [{ weekStart: "2026-08-10" }, { weekStart: NEXT }, { weekStart: LAST }],
      newer: null,
    });
    // One that was marked leaves the row, and not the older ones.
    await mark("2026-08-17");
    expect(await row()).toMatchObject({
      week: { weekStart: "2026-08-10", status: "ready" },
      older: [{ weekStart: NEXT }, { weekStart: LAST }],
      newer: null,
    });
    for (const weekStart of [LAST, NEXT, "2026-08-10"]) await mark(weekStart);
    expect(await weeks()).toEqual(["2026-08-17 reviewed"]);
  });

  it("asks for no week that ended before they accepted", async () => {
    await logged("2026-07-28"); // Theirs, with a coach or without.
    await terms({ acceptedAt: new Date("2026-08-02T23:30:00Z") }); // Monday in Lisbon.
    const nothing = { week: null, older: [], newer: null };
    expect(await row()).toMatchObject({ ...nothing, firstWeekEnds: "2026-08-09" });
    await terms({ startDate: "2026-08-12" });
    expect(await row()).toMatchObject({ ...nothing, firstWeekEnds: "2026-08-16" });
    // A week ended after they accepted, and before the start.
    at("2026-08-11T09:00:00Z");
    expect(await row()).toMatchObject({ ...nothing, firstWeekEnds: "2026-08-16" });
    at("2026-08-17T09:00:00Z");
    expect(await weeks()).toEqual(["2026-08-10 waiting"]);
  });

  it("keeps what was left of a week when the same person accepts again", async () => {
    await answered("2026-07-13");
    await coach.reviews.saveDraft({ clientId, weekStart: "2026-07-20", was: "", text: "Hal" });
    await terms({ acceptedAt: new Date("2026-08-03T07:00:00Z") });
    expect(await weeks()).toEqual(["2026-07-20 ready", "2026-07-13 ready"]);
    expect((await row()).week).toMatchObject({ draft: true, checkin: false });
    // Typed and cleared, so nothing is left.
    await coach.reviews.saveDraft({ clientId, weekStart: "2026-07-20", was: "Hal", text: "" });
    expect(await weeks()).toEqual(["2026-07-13 ready"]);
  });

  it("ends a week where the client is", async () => {
    at("2026-08-02T23:30:00Z"); // Monday in Lisbon, Sunday in São Paulo.
    expect(await weeks()).toEqual([`${LAST} waiting`]);
    await terms({ timeZone: "America/Sao_Paulo" });
    expect(await row()).toMatchObject({ week: null, firstWeekEnds: "2026-08-02" });
  });

  it("waits after the coach opened a week again, until the client saved a day", async () => {
    await answered(LAST);
    await mark(LAST);
    expect(await weeks()).toEqual([`${LAST} reviewed`]);
    await coach.reviews.reopen({ clientId, weekStart: LAST });
    expect((await row()).week).toMatchObject({ status: "waiting", reopened: true });
    at("2026-08-03T10:00:00Z");
    // Of another week, so it answers nothing.
    await mine.saveDay({ date: NEXT, values: { steps: 5 } });
    expect((await row()).week).toMatchObject({ status: "waiting", reopened: true });
    await mine.saveDay({ date: "2026-07-30", values: { steps: 5 } });
    expect((await row()).week).toMatchObject({ status: "ready", reopened: true });
  });

  it("stops waiting when the client sends the weekly check-in again", async () => {
    await answered(LAST);
    await mark(LAST);
    await coach.reviews.reopen({ clientId, weekStart: LAST });
    at("2026-08-03T10:00:00Z");
    await mine.saveWeek({ weekStart: LAST, hunger: 5 });
    expect((await row()).week).toMatchObject({ status: "ready", reopened: true });
  });

  it("is ready again when nobody answered an opened week in time", async () => {
    await answered(LAST);
    await mark(LAST);
    await coach.reviews.reopen({ clientId, weekStart: LAST });
    at("2026-08-10T09:00:00Z");
    expect(await weeks()).toEqual([`${NEXT} waiting`, `${LAST} ready`]);
  });

  it("applies each client's own start date and time zone", async () => {
    await terms({ startDate: "2026-07-29" });
    await terms({ timeZone: "Asia/Tokyo" }, "sibling");
    for (const id of [person.client, person.sibling]) {
      await logged("2026-07-28", 1, id);
      await logged("2026-07-30", 1, id);
    }
    expect((await row()).week!.daysLogged).toBe(1);
    expect((await row(person.sibling)).week!.daysLogged).toBe(2);
  });

  it("counts no day that was cleared", async () => {
    await logged("2026-07-28");
    await mine.saveDay({ date: "2026-07-28", values: { steps: null } });
    expect((await row()).week!.daysLogged).toBe(0);
  });

  it("counts the days of eight weeks, and says when it did not", async () => {
    await terms({ acceptedAt: past });
    await logged(START);
    at("2026-08-31T09:00:00Z"); // The week of the start is the eighth.
    expect((await row()).older.at(-1)).toMatchObject({ weekStart: START, daysLogged: 1 });
    at("2026-09-07T09:00:00Z");
    expect((await row()).older.at(-1)).toMatchObject({ weekStart: START, daysLogged: null });
  });

  it("lists nobody after the end, and answers a coach with no Active client", async () => {
    vi.useRealTimers(); // The rows of the test world were made after August.
    await coach.clients.end({ clientId });
    expect((await coach.reviews.inbox()).map((one) => one.clientId)).toEqual([person.sibling]);
    await coach.clients.end({ clientId: person.sibling });
    expect(await coach.reviews.inbox()).toEqual([]);
  });

  it("is in the order of the names it shows", async () => {
    const named = async (first: string | null, second: string | null) => {
      const set = (name: string | null, id: string) =>
        db.update(users).set({ name }).where(eq(users.id, id));
      await set(first, person.client);
      await set(second, person.sibling);
      return (await coach.reviews.inbox()).map(({ name }) => name);
    };
    // The coach's own words for them are the other way round.
    await terms({ clientLabel: "A" }, "sibling");
    await terms({ clientLabel: "Z" });
    expect(await named("Bruno", "Carla")).toEqual(["Bruno", "Carla"]);
    // As a person sorts, not by the codes of the letters.
    expect(await named("Zé", "álvaro")).toEqual(["álvaro", "Zé"]);
    // Without a name, by what is shown for it.
    expect(await named(null, "Carla")).toEqual(["Carla", "Z"]);
  });

  // Every row is read for all clients at once, and shared out afterwards.
  it("takes no review or draft of one client for another", async () => {
    const { client, sibling } = person;
    for (const [marked, other] of [
      [client, sibling],
      [sibling, client],
    ]) {
      await db
        .delete(weeklyReviews)
        .where(inArray(weeklyReviews.relationshipId, [relationship.active, relationship.sibling]));
      await coach.reviews.saveDraft({ clientId: marked, weekStart: LAST, was: "", text: "x" });
      expect((await row(marked)).week).toMatchObject({ status: "waiting", draft: true });
      expect((await row(other)).week).toMatchObject({ status: "waiting", draft: false });
      await mark(LAST, "Well done", marked);
      expect(await weeks(marked)).toEqual([`${LAST} reviewed`]);
      expect(await weeks(other)).toEqual([`${LAST} waiting`]);
    }
  });
});
