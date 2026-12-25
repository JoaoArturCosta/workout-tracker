import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, lte, sql } from "drizzle-orm";
import { DateTime, Effect } from "effect";

import {
  hasEveryScore,
  type DayToSave,
  type OwnWeekToRead,
  type WeekToSave,
} from "@/lib/checkins/input";
import { summarizeWeek } from "@/lib/checkins/summary";
import {
  isDayOpen,
  isTodaySomewhere,
  isWeekOpen,
  offeredDays,
  readToday,
  weeksToReport,
} from "@/lib/checkins/window";
import { targetsInForce } from "@/lib/coaching/targets";
import { addDays, firstWeekWith, localDateIn, weekStartOf } from "@/lib/coaching/weeks";
import type { Database } from "@/lib/db";
import {
  dailyCheckins,
  weeklyCheckins,
  weeklyReviews,
  workoutSessions,
} from "@/lib/db/schema";
import { Tx } from "@/server/effect/db";
import { inTurn, type ReadOrder } from "@/server/effect/reads";
import {
  isOwn,
  type LockedAthlete,
  type Membership,
  type SignedInUserId,
  type Subject,
} from "./access";
import { anyOf } from "./any-of";
import { listTargets, relationshipOf, type Reader } from "./profiles";
import { refuse } from "./relationships";
import { sinceInstant } from "./since";

// A day belongs to the athlete, and a weekly check-in to the relationship. A day is a
// date, so it is compared with the start date itself. Only a workout has a time, and
// is compared with the instant at which that date began where the client is.

type ReadDatabase = Pick<Database, "select">;

const laterOf = (a: string, b: string) => (a > b ? a : b);

/** Whether the coach sees a day of this week, so that it has a weekly check-in. */
const reachesStart = (weekStart: string, { since }: Pick<Reader, "since">) =>
  weekStart >= firstWeekWith(since);

interface DaySpan {
  athleteId: string;
  /** Both dates are included. */
  from: string;
  to: string;
}

/** It does not look at a start date: that is up to the caller. */
const selectDays = (db: ReadDatabase, spans: DaySpan[]) =>
  db
    .select()
    .from(dailyCheckins)
    .where(
      anyOf(
        spans.map(({ athleteId, from, to }) =>
          and(
            eq(dailyCheckins.userId, athleteId),
            gte(dailyCheckins.localDate, from),
            lte(dailyCheckins.localDate, to)
          )
        )
      )
    )
    .orderBy(asc(dailyCheckins.localDate));

const listDays = (db: ReadDatabase, { athleteId }: Reader, from: string, to: string) =>
  selectDays(db, [{ athleteId, from, to }]);

/** The dates to read of one client. Both are included. */
interface SubjectSpan {
  subject: Subject;
  from: string;
  to: string;
}

/** Of several clients, each from their own start date on, whatever `from` says. */
export const listAllDays = (db: ReadDatabase, spans: SubjectSpan[]) =>
  selectDays(
    db,
    spans.map(({ subject: { athleteId, since }, from, to }) => ({
      athleteId,
      from: laterOf(from, since),
      to,
    }))
  );

/** A week that ended before the start has nothing. */
const weekliesOf = (reader: Reader) =>
  and(
    eq(weeklyCheckins.relationshipId, relationshipOf(reader)),
    gte(weeklyCheckins.weekStart, firstWeekWith(reader.since))
  );

/** What several clients sent for the weeks that begin in these dates. */
export const listAllWeeklies = (db: ReadDatabase, spans: SubjectSpan[]) =>
  db
    .select({
      relationshipId: weeklyCheckins.relationshipId,
      weekStart: weeklyCheckins.weekStart,
      adherence: weeklyCheckins.adherence,
      hunger: weeklyCheckins.hunger,
      sleepQuality: weeklyCheckins.sleepQuality,
      energy: weeklyCheckins.energy,
      stress: weeklyCheckins.stress,
      drive: weeklyCheckins.drive,
      summary: weeklyCheckins.summary,
      updatedAt: weeklyCheckins.updatedAt,
    })
    .from(weeklyCheckins)
    .where(
      anyOf(
        spans.map(({ subject, from, to }) =>
          and(
            weekliesOf(subject),
            gte(weeklyCheckins.weekStart, from),
            lte(weeklyCheckins.weekStart, to)
          )
        )
      )
    );

/** For which weeks before `from` they sent something, and not what. */
export const listOlderWeeklies = (db: ReadDatabase, spans: SubjectSpan[]) =>
  db
    .select({
      relationshipId: weeklyCheckins.relationshipId,
      weekStart: weeklyCheckins.weekStart,
    })
    .from(weeklyCheckins)
    .where(
      anyOf(
        spans.map(({ subject, from }) =>
          and(weekliesOf(subject), lt(weeklyCheckins.weekStart, from))
        )
      )
    );

/** What was sent for these weeks. */
const listWeeklies = (db: ReadDatabase, reader: Reader, weeks: string[]) =>
  db
    .select()
    .from(weeklyCheckins)
    .where(and(weekliesOf(reader), inArray(weeklyCheckins.weekStart, weeks)));

/**
 * Which of these weeks the client cannot change, because their coach marked them as
 * reviewed. A former coach's review, or one from before a later start, closes nothing:
 * nobody could open it again.
 */
const listReviewed = async (
  db: ReadDatabase,
  { relationshipId, since }: Membership,
  weeks: string[]
) => {
  const rows = await db
    .select({ weekStart: weeklyReviews.weekStart })
    .from(weeklyReviews)
    .where(
      and(
        eq(weeklyReviews.relationshipId, relationshipId),
        inArray(weeklyReviews.weekStart, weeks),
        gte(weeklyReviews.weekStart, firstWeekWith(since)),
        isNotNull(weeklyReviews.reviewedAt),
        isNull(weeklyReviews.reopenedAt)
      )
    );
  return rows.map(({ weekStart }) => weekStart);
};

/** How many workouts each Coaching week has, by its first day. Both dates are included. */
const countWorkouts = async (
  db: ReadDatabase,
  { athleteId, timeZone, checkinWeekday }: Reader,
  from: string,
  to: string
) => {
  const rows = await db
    .select({ startTime: workoutSessions.startTime })
    .from(workoutSessions)
    .where(
      and(
        eq(workoutSessions.userId, athleteId),
        inArray(workoutSessions.status, ["Completed", "Partial"]),
        gte(workoutSessions.startTime, sinceInstant({ since: from, timeZone })),
        lt(workoutSessions.startTime, sinceInstant({ since: addDays(to, 1), timeZone }))
      )
    );
  const counts = new Map<string, number>();
  for (const { startTime } of rows) {
    const weekStart = weekStartOf(localDateIn(timeZone, startTime), checkinWeekday);
    counts.set(weekStart, (counts.get(weekStart) ?? 0) + 1);
  }
  return counts;
};

/**
 * Coaching weeks as the coach sees them, the oldest first. The client gets the same
 * numbers. `first` and `last` are first days of weeks. It takes as many queries for
 * eight weeks as for one.
 */
export const readWeeks = async (
  db: ReadDatabase,
  reader: Reader,
  { first, last }: { first: string; last: string },
  now: Date,
  inOrder: ReadOrder = inTurn
) => {
  const { since } = reader;
  const today = localDateIn(reader.timeZone, now);
  const end = addDays(last, 6);
  const starts: string[] = [];
  for (let start = first; start <= last; start = addDays(start, 7)) starts.push(start);
  const [rows, checkins, allTargets, workouts] = await inOrder(
    // With the week before, for the weight change.
    () => listDays(db, reader, laterOf(addDays(first, -7), since), end),
    () => listWeeklies(db, reader, starts),
    () => listTargets(db, reader),
    () => countWorkouts(db, reader, laterOf(first, since), end)
  );

  const daysOf = (start: string) =>
    rows.filter(({ localDate }) => start <= localDate && localDate < addDays(start, 7));
  return starts.map((weekStart) => {
    const days = daysOf(weekStart);
    const before = daysOf(addDays(weekStart, -7));
    const checkin = checkins.find((row) => row.weekStart === weekStart) ?? null;
    const targets = targetsInForce(allTargets, weekStart);
    // By the calendar of the coaching, so that both sides get the same verdicts.
    const ended = today > addDays(weekStart, 6);
    const saves = [...before, ...days, ...(checkin ? [checkin] : [])].map((row) =>
      row.updatedAt.getTime()
    );
    return {
      weekStart,
      days,
      checkin,
      targets,
      summary: summarizeWeek({
        week: days,
        before,
        workouts: workouts.get(weekStart) ?? 0,
        targets,
        isWhole: since <= weekStart,
        ended,
      }),
      ended,
      changedAt: saves.length > 0 ? new Date(Math.max(...saves)) : null,
    };
  });
};
export type WeekRead = Awaited<ReturnType<typeof readWeeks>>[number];

const readWeek = async (db: ReadDatabase, reader: Reader, weekStart: string, now: Date) => {
  const [week] = await readWeeks(db, reader, { first: weekStart, last: weekStart }, now);
  return week;
};

/**
 * The client's own week, with what their screen needs to log more. They also see their
 * days from before the start, which count in none of the numbers.
 */
export const readOwnWeek = async (
  db: ReadDatabase,
  own: Membership,
  { date, today: device }: OwnWeekToRead,
  now: Date
) => {
  const { checkinWeekday, since, timeZone } = own;
  const today = readToday(device, now, timeZone);
  const week = await readWeek(db, own, weekStartOf(date, checkinWeekday), now);
  const due = weeksToReport(today, checkinWeekday).filter((weekStart) =>
    reachesStart(weekStart, own)
  );
  const reviewed = await listReviewed(db, own, [week.weekStart, ...due]);
  const reportable = due.filter((weekStart) => !reviewed.includes(weekStart));
  const sent = await listWeeklies(db, own, reportable);
  const reports = reportable.map((weekStart) => ({
    weekStart,
    checkin: sent.find((row) => row.weekStart === weekStart) ?? null,
  }));
  return {
    ...week,
    relationshipId: own.relationshipId,
    days: await listDays(db, own, week.weekStart, addDays(week.weekStart, 6)),
    reviewed: reviewed.includes(week.weekStart),
    sharedFrom: since,
    today,
    openDays: offeredDays(today, checkinWeekday),
    // The earliest that is not sent yet. Once all are, the latest, to be corrected.
    report: reports.find(({ checkin }) => !checkin) ?? reports.at(-1) ?? null,
  };
};

/** Of their own days, the latest that has a weight. It needs no coach. */
export const readLatestWeight = async (db: ReadDatabase, self: SignedInUserId) => {
  const [latest = null] = await db
    .select({
      date: dailyCheckins.localDate,
      // The filter below: a row that comes back has one.
      weightKg: sql<number>`${dailyCheckins.weightKg}`.mapWith(dailyCheckins.weightKg),
    })
    .from(dailyCheckins)
    .where(and(isOwn(dailyCheckins.userId, self), isNotNull(dailyCheckins.weightKg)))
    .orderBy(desc(dailyCheckins.localDate))
    .limit(1);
  return latest;
};

const ok = { ok: true as const };

/** Call it after the lock: the coach can mark the week while a save waits. */
const refuseReviewed = (membership: Membership, weekStart: string) =>
  Effect.gen(function* () {
    const tx = yield* Tx;
    const reviewed = yield* tx.run((q) => listReviewed(q, membership, [weekStart]));
    if (reviewed.length > 0) return yield* refuse("WEEK_REVIEWED");
  });

/**
 * Changes only the values that were sent, in one statement. Someone without a coach
 * has no Coaching weeks, so only today is open to them, and no review closes it.
 */
export const saveDay = ({ athleteId, membership }: LockedAthlete, { date, values }: DayToSave) =>
  Effect.gen(function* () {
    const tx = yield* Tx;
    // After the lock: the day can close while this waits.
    const updatedAt = yield* DateTime.nowAsDate;
    const isOpen = membership
      ? isDayOpen(date, updatedAt, membership.checkinWeekday)
      : isTodaySomewhere(date, updatedAt);
    if (!isOpen) return yield* refuse("CHECKIN_DAY_NOT_OPEN");
    if (membership) {
      yield* refuseReviewed(membership, weekStartOf(date, membership.checkinWeekday));
    }
    const changes = { ...values, updatedAt };
    yield* tx.run((q) =>
      q
        .insert(dailyCheckins)
        .values({ userId: athleteId, localDate: date, ...changes })
        .onConflictDoUpdate({
          target: [dailyCheckins.userId, dailyCheckins.localDate],
          set: changes,
        })
    );
    return ok;
  });

type Answers = Omit<WeekToSave, "weekStart" | "relationshipId" | "updatedAt">;

/**
 * Call it after the lock. A page that did not read what is stored now would replace it
 * unseen. The same answers again replace nothing: the first save's answer was lost.
 */
const refuseUnread = (
  membership: Membership,
  weekStart: string,
  readAt: Date | null,
  answers: Answers
) =>
  Effect.gen(function* () {
    const tx = yield* Tx;
    const [stored] = yield* tx.run((q) => listWeeklies(q, membership, [weekStart]));
    if (stored?.updatedAt.getTime() === readAt?.getTime()) return;
    const isStored =
      stored !== undefined &&
      (Object.keys(answers) as (keyof Answers)[]).every(
        (name) => answers[name] === undefined || answers[name] === stored[name]
      );
    if (!isStored) return yield* refuse("CHECKIN_WEEK_CHANGED");
  });

/** Changes only the answers that were sent. The first time, every score must be. */
export const saveWeek = (
  { membership }: LockedAthlete,
  { weekStart, relationshipId: readFor, updatedAt: readAt, ...answers }: WeekToSave
) =>
  Effect.gen(function* () {
    // The same answer for every other id, so that it does not say which ones exist.
    if (!membership || (readFor !== undefined && readFor !== membership.relationshipId)) {
      return yield* refuse("RELATIONSHIP_NOT_FOUND");
    }
    const { relationshipId, checkinWeekday } = membership;
    const tx = yield* Tx;
    const updatedAt = yield* DateTime.nowAsDate;
    if (
      !isWeekOpen(weekStart, updatedAt, checkinWeekday) ||
      !reachesStart(weekStart, membership)
    ) {
      return yield* refuse("CHECKIN_WEEK_NOT_OPEN");
    }
    yield* refuseReviewed(membership, weekStart);
    if (readAt !== undefined) yield* refuseUnread(membership, weekStart, readAt, answers);
    const changes = { ...answers, updatedAt };
    if (hasEveryScore(answers)) {
      yield* tx.run((q) =>
        q
          .insert(weeklyCheckins)
          .values({ relationshipId, weekStart, ...changes })
          .onConflictDoUpdate({
            target: [weeklyCheckins.relationshipId, weeklyCheckins.weekStart],
            set: changes,
          })
      );
      return ok;
    }
    const corrected = yield* tx.run((q) =>
      q
        .update(weeklyCheckins)
        .set(changes)
        .where(
          and(
            eq(weeklyCheckins.relationshipId, relationshipId),
            eq(weeklyCheckins.weekStart, weekStart)
          )
        )
        .returning({ id: weeklyCheckins.id })
    );
    return corrected.length > 0 ? ok : yield* refuse("CHECKIN_WEEK_INCOMPLETE");
  });
