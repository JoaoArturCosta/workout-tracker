import { and, eq, inArray } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { addDays } from "@/lib/coaching/weeks";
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
  const train = (startTime: string, userId = clientId) =>
    db.insert(workoutSessions).values({
      userId,
      templateId: world.athleteIds.client.templateId,
      templateName: "Invented",
      status: "Completed",
      startTime: new Date(startTime),
    });
  const targets = (effectiveFrom: string, steps: number, name: "active" | "sibling" = "active") =>
    db.insert(dailyTargets).values({
      relationshipId: relationship[name],
      effectiveFrom,
      steps,
      updatedAt: past,
    });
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
    expect((await row()).week).toMatchObject({ status: "reviewed", reopened: false });
    await coach.reviews.reopen({ clientId, weekStart: LAST });
    expect((await row()).week).toMatchObject({ status: "waiting", reopened: true });
    // A workout is no answer: it can come from a device that was offline.
    await train("2026-07-30T18:00:00Z");
    expect((await row()).week).toMatchObject({ status: "waiting", reopened: true });
    // At the same instant nobody can tell which came first. The coach's word stands.
    await mine.saveDay({ date: "2026-07-29", values: { steps: 5 } });
    expect((await row()).week).toMatchObject({ status: "waiting", daysLogged: 1 });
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

  it("still tells of an old week whether it was sent, and has a draft", async () => {
    await terms({ startDate: "2026-05-04", acceptedAt: new Date("2026-05-04T10:00:00Z") });
    await answered("2026-05-11");
    await coach.reviews.saveDraft({ clientId, weekStart: "2026-05-18", was: "", text: "Hal" });
    const old = { status: "ready", daysLogged: null, reopened: false };
    expect((await row()).older.slice(-4)).toEqual([
      // The eighth ended week is 8 June, so none of these is compared.
      { ...old, weekStart: "2026-05-25", checkin: false, draft: false },
      { ...old, weekStart: "2026-05-18", checkin: false, draft: true },
      { ...old, weekStart: "2026-05-11", checkin: true, draft: false },
      { ...old, weekStart: "2026-05-04", checkin: false, draft: false },
    ]);
    // Accepted again since: only what was left of the earlier period is listed.
    await terms({ acceptedAt: new Date("2026-08-03T07:00:00Z") });
    expect(await weeks()).toEqual(["2026-05-18 ready", "2026-05-11 ready"]);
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

  it("says that a number changed after the mark, until it is marked again", async () => {
    await answered(LAST);
    await logged("2026-07-28");
    await logged("2026-07-21");
    await mark(LAST);
    expect(await weeks()).toEqual([`${LAST} reviewed`]);
    await train("2026-07-30T18:00:00Z");
    expect(await weeks()).toEqual([`${LAST} changed`]);
    await mark(LAST);
    expect(await weeks()).toEqual([`${LAST} reviewed`]);
    // Of the week before, which the coach compared it with.
    await db
      .update(dailyCheckins)
      .set({ steps: 2 })
      .where(and(eq(dailyCheckins.userId, clientId), eq(dailyCheckins.localDate, "2026-07-21")));
    expect(await weeks()).toEqual([`${LAST} changed`]);
  });

  it("keeps a changed week for eight weeks", async () => {
    await mark(LAST);
    await train("2026-07-30T18:00:00Z");
    for (const now of [MONDAY, "2026-08-10T09:00:00Z", "2026-09-21T09:00:00Z"]) {
      at(now);
      expect(await weeks()).toContain(`${LAST} changed`);
    }
    // After that only the review screen says so.
    at("2026-09-28T09:00:00Z");
    expect(await weeks()).not.toContain(`${LAST} changed`);
    const { review } = await coach.reviews.week({ clientId, date: LAST });
    expect(review.changedSince).toBe(true);
  });

  it("says so of both weeks that a late workout changed", async () => {
    await terms({ acceptedAt: past });
    for (const weekStart of [START, "2026-07-13", "2026-07-20", LAST]) await mark(weekStart);
    await train("2026-07-14T18:00:00Z");
    expect(await row()).toMatchObject({
      week: { weekStart: "2026-07-20", status: "changed" },
      older: [{ weekStart: "2026-07-13", status: "changed" }],
      newer: null,
    });
  });

  it("does not call the oldest week changed for what came before it", async () => {
    await terms({ startDate: "2026-05-04", acceptedAt: past });
    await logged("2026-06-02");
    await answered("2026-06-01");
    await answered("2026-06-08");
    await train("2026-06-03T18:00:00Z");
    // The eighth of the weeks that ended.
    await mark("2026-06-08");
    expect((await weeks()).filter((one) => one.startsWith("2026-06-08"))).toEqual([]);
  });

  it("keeps a reviewed week whose newer text was not published, at any age", async () => {
    await mark(LAST);
    const draft = (was: string, text: string) =>
      coach.reviews.saveDraft({ clientId, weekStart: LAST, was, text });
    await draft("Well done", "More");
    expect((await row()).week).toMatchObject({ status: "unpublished", draft: true });
    at("2026-12-07T09:00:00Z");
    expect(await weeks()).toContain(`${LAST} unpublished`);
    // The client still reads the text that the coach took out.
    await draft("More", "");
    expect((await row()).older.at(-1)).toMatchObject({ status: "unpublished", draft: false });
    // Typed back, so there is nothing to publish.
    await draft("", "Well done");
    expect(await weeks()).not.toContain(`${LAST} unpublished`);
    await draft("Well done", "More");
    await mark(LAST, "More");
    expect(await weeks()).not.toContain(`${LAST} unpublished`);
  });

  it("calls a week with both changed, and does not hide the text", async () => {
    await mark(LAST);
    await train("2026-07-30T18:00:00Z");
    await coach.reviews.saveDraft({ clientId, weekStart: LAST, was: "Well done", text: "More" });
    expect((await row()).week).toMatchObject({ status: "changed", draft: true });
  });

  it("calls a review of an older release reviewed", async () => {
    await mark(LAST);
    await train("2026-07-30T18:00:00Z");
    await db
      .update(weeklyReviews)
      .set({ reviewedVersion: "0-older" })
      .where(eq(weeklyReviews.relationshipId, relationship.active));
    expect(await weeks()).toEqual([`${LAST} reviewed`]);
  });

  it("takes no workout or target of one client for another", async () => {
    for (const id of [person.client, person.sibling]) await mark(LAST, "", id);
    await train("2026-07-30T18:00:00Z", person.sibling);
    expect(await weeks()).toEqual([`${LAST} reviewed`]);
    expect(await weeks(person.sibling)).toEqual([`${LAST} changed`]);
    await mark(LAST, "", person.sibling);
    await targets(START, 8000);
    expect(await weeks()).toEqual([`${LAST} changed`]);
    expect(await weeks(person.sibling)).toEqual([`${LAST} reviewed`]);
  });

  it("compares each client with their own numbers, zone and Check-in day", async () => {
    const lisbon = { timeZone: "Europe/Lisbon", checkinWeekday: 1, acceptedAt: past };
    const tokyo = { timeZone: "Asia/Tokyo", checkinWeekday: 3, acceptedAt: past };
    // The first minutes of a week and the last evening of it, in both places.
    const times = ["2026-07-21T15:30", "2026-07-26T23:30", "2026-07-28T14:30", "2026-08-02T18:00"];
    for (const id of [person.client, person.sibling]) {
      for (const time of times) await train(`${time}:00Z`, id);
    }
    await targets(START, 8000);
    await targets(START, 5000, "sibling");
    // Of a later week, so they are not in the one that was marked.
    await targets("2026-08-10", 1);
    await targets("2026-08-12", 2, "sibling");
    for (const [first, second] of [
      [lisbon, tokyo],
      [tokyo, lisbon],
    ]) {
      await terms(first);
      await terms(second, "sibling");
      for (const id of [person.client, person.sibling]) {
        const { week, newer } = await row(id);
        const { weekStart } = newer ?? week!;
        await mark(weekStart, "Well done", id);
        const all = [(await row(id)).week, ...(await row(id)).older];
        // Marked and not changed, so it is not among those that need a look.
        expect(all.filter((one) => one?.weekStart === weekStart)).toEqual([]);
      }
    }
  });

  // The two screens may not disagree about one week. `reviews.integration.test.ts` asks
  // the same after every kind of change.
  it("agrees with the review screen, also in the week of the start", async () => {
    const both = async () => {
      const { review } = await coach.reviews.week({ clientId, date: LAST });
      const listed = (await weeks()).includes(`${LAST} changed`);
      return { shown: review.changedSince, listed };
    };
    await answered(LAST);
    for (let n = 0; n < 14; n++) await logged(addDays("2026-07-20", n), 1000 + n);
    await train("2026-07-22T18:00:00Z");
    await train("2026-07-30T18:00:00Z");
    await targets(START, 8000);
    // The first days of the last two are hidden.
    for (const startDate of [START, LAST, "2026-07-29"]) {
      await terms({ startDate });
      await mark(LAST);
      expect(await both()).toEqual({ shown: false, listed: false });
    }
    await terms({ startDate: "2026-07-30" });
    expect(await both()).toEqual({ shown: true, listed: true });
  });
});
