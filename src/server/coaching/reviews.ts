import { createHash } from "node:crypto";

import { and, desc, eq, gte, isNotNull, lte } from "drizzle-orm";
import { DateTime, Effect } from "effect";

import { DAY_LIMITS, SCORE_LIMITS, TARGET_LIMITS } from "@/lib/coaching/limits";
import { addDays, firstWeekWith, localDateIn, weekIndexOf, weekStartOf } from "@/lib/coaching/weeks";
import type { Database } from "@/lib/db";
import { weeklyReviews } from "@/lib/db/schema";
import { Tx } from "@/server/effect/db";
import { inTurn, type ReadOrder } from "@/server/effect/reads";
import type { LockedSubject, Membership, Subject } from "./access";
import { anyOf } from "./any-of";
import { readWeeks, type WeekRead } from "./checkins";
import { relationshipOf, type Reader } from "./profiles";
import { refuse } from "./relationships";
import { getTrainingLog } from "./training";

// A coach looks at one Coaching week, writes about it and marks it as reviewed. From
// then on the client reads the feedback and cannot change the week. See ADR 0017.

type ReadDatabase = Pick<Database, "select">;
type Review = typeof weeklyReviews.$inferSelect;
type Workouts = Awaited<ReturnType<typeof getTrainingLog>>["workouts"];

/** The week under review and those before it. The inbox reads as many. */
export const TREND_WEEKS = 8;
/** How many weeks of feedback one answer to the client holds. */
const FEEDBACK_WEEKS = 12;

/** Names what goes into the digest. Change it with `versionOf`. */
const VERSION_PREFIX = "1-";
export const isComparable = (version: string) => version.startsWith(VERSION_PREFIX);

/** The filled fields, by name. A column that is added later changes no old digest. */
const filled = (values: object | null, fields: object) => {
  const given = (values ?? {}) as Record<string, unknown>;
  return Object.keys(fields)
    .sort()
    .map((name) => [name, given[name] ?? null])
    .filter(([, value]) => value !== null);
};

/** What is stored for a week. None of it is computed. */
export type StoredWeek = Pick<WeekRead, "weekStart" | "days" | "checkin" | "targets">;

/** The days that hold something. One that was cleared does not. */
export const daysOf = (week: StoredWeek | undefined) =>
  (week?.days ?? [])
    .map((day) => [day.localDate, filled(day, DAY_LIMITS)])
    .filter(([, values]) => values.length > 0);

/**
 * A digest of what is stored for the two weeks that the coach compares. It holds no
 * number that this code computes, so a release that computes another way changes none.
 * Nothing in it is hidden from the coach. The time of a save is not in it either: the
 * same values saved again are no change.
 */
export const versionOf = (
  { relationshipId, since }: { relationshipId: string; since: string },
  { week, before, workouts }: { week: StoredWeek; before?: StoredWeek; workouts: Workouts }
) => {
  const seen = [
    relationshipId,
    week.weekStart,
    since > week.weekStart ? since : null,
    daysOf(week),
    [filled(week.checkin, SCORE_LIMITS), week.checkin?.summary ?? null],
    filled(week.targets, TARGET_LIMITS),
    daysOf(before),
    // Without the note of that week, which the coach does not see here.
    filled(before?.checkin ?? null, SCORE_LIMITS),
    workouts.map(({ id, status, localDate, exercises }) => [
      id,
      status,
      localDate,
      exercises.map(({ exerciseId, mode, sets }) => [
        exerciseId,
        mode,
        sets.map(({ setNumber, externalLoadKg, actualReps, actualSeconds, rpe }) => [
          setNumber,
          externalLoadKg,
          actualReps,
          actualSeconds,
          rpe,
        ]),
      ]),
    ]),
  ];
  const digest = createHash("sha256").update(JSON.stringify(seen)).digest("base64url");
  return VERSION_PREFIX + digest;
};

/** After a later start, the review of a week that ended before it is hidden again. */
const ofRelationship = (reader: Reader) =>
  and(
    eq(weeklyReviews.relationshipId, relationshipOf(reader)),
    gte(weeklyReviews.weekStart, firstWeekWith(reader.since))
  );

/** `first` and `last` are first days of weeks. */
const listReviews = (
  db: ReadDatabase,
  subject: Subject,
  { first, last }: { first: string; last: string }
) =>
  db
    .select()
    .from(weeklyReviews)
    .where(
      and(
        ofRelationship(subject),
        gte(weeklyReviews.weekStart, first),
        lte(weeklyReviews.weekStart, last)
      )
    );

/** Every review of several clients that their coach sees, of any week, with its texts. */
export const listAllReviews = (db: ReadDatabase, subjects: Subject[]) =>
  db.select().from(weeklyReviews).where(anyOf(subjects.map(ofRelationship)));

type ReviewState = "none" | "draft" | "reviewed" | "reopened";
export const stateOf = (review: Review | undefined): ReviewState => {
  // A draft that was typed and cleared leaves a row that says nothing.
  if (!review?.reviewedAt) return review?.draft ? "draft" : "none";
  return review.reopenedAt ? "reopened" : "reviewed";
};
/** What the coach's text box holds. */
const textOf = (review: Review | undefined) => review?.draft ?? review?.feedback ?? "";

/** The first day of the current week, and of the first one that the coach sees. */
export const weeksOf = ({ timeZone, checkinWeekday, since }: Subject, now: Date) => ({
  current: weekStartOf(localDateIn(timeZone, now), checkinWeekday),
  first: weekStartOf(since, checkinWeekday),
});

interface SeenWeek {
  weekStart: string;
  now: Date;
  inOrder: ReadOrder;
}

const readSeen = async (
  db: ReadDatabase,
  subject: Subject,
  { weekStart, now, inOrder }: SeenWeek
) => {
  const { current, first } = weeksOf(subject, now);
  const oldest = addDays(weekStart, -7 * (TREND_WEEKS - 1));
  const shown = { first: oldest > first ? oldest : first, last: weekStart };
  const [weeks, training, reviews] = await inOrder(
    () => readWeeks(db, subject, shown, now, inOrder),
    () => getTrainingLog(db, subject, { until: addDays(weekStart, 6), now, weekCount: 2 }),
    () => listReviews(db, subject, shown)
  );
  const reviewOf = (start: string) => reviews.find((row) => row.weekStart === start);
  const review = reviewOf(weekStart);
  const reviewedVersion = review?.reviewedVersion ?? null;
  const week = weeks[weeks.length - 1];
  const version = versionOf(
    { relationshipId: relationshipOf(subject), since: subject.since },
    { week, before: weeks.at(-2), workouts: training.workouts }
  );
  return {
    current,
    first,
    week,
    trend: weeks.map(({ weekStart: start, checkin, targets, summary }) => ({
      weekStart: start,
      index: weekIndexOf(start, subject.since, subject.checkinWeekday),
      checkin,
      targets,
      summary,
      review: stateOf(reviewOf(start)),
    })),
    training,
    review: {
      state: stateOf(review),
      text: textOf(review),
      published: review?.feedback ?? null,
      reviewedAt: review?.reviewedAt ?? null,
      changedSince:
        reviewedVersion !== null && isComparable(reviewedVersion)
          ? reviewedVersion !== version
          : null,
    },
    /** What the client reads about the week before. A draft of it is not here. */
    lastFeedback: reviewOf(addDays(weekStart, -7))?.feedback ?? null,
    version,
  };
};

/** The week that holds `date`, or the current one. Null: the coach may not see it. */
export const readReviewWeek = async (
  db: ReadDatabase,
  subject: Subject,
  { date, now, inOrder }: { date: string | null; now: Date; inOrder: ReadOrder }
) => {
  const { current, first } = weeksOf(subject, now);
  const weekStart = date === null ? current : weekStartOf(date, subject.checkinWeekday);
  if (weekStart < first || weekStart > current) return null;
  return readSeen(db, subject, { weekStart, now, inOrder });
};

const ok = { ok: true as const };

interface Written {
  weekStart: string;
  /** What the text box held before the coach typed. */
  was: string;
  text: string;
}

/** The stored review of a week that this coach may write about, after the lock. */
const findWeek = (subject: LockedSubject, weekStart: string) =>
  Effect.gen(function* () {
    const tx = yield* Tx;
    // The week can end, or change, while this waits.
    const now = yield* DateTime.nowAsDate;
    const { current, first } = weeksOf(subject, now);
    const isFirstDay = weekStartOf(weekStart, subject.checkinWeekday) === weekStart;
    if (!isFirstDay || weekStart < first || weekStart > current) {
      return yield* refuse("WEEK_NOT_THEIRS");
    }
    const [review] = yield* tx.run((q) =>
      listReviews(q, subject, { first: weekStart, last: weekStart })
    );
    return { now, review };
  });

const store = (
  { actor: { relationshipId } }: LockedSubject,
  weekStart: string,
  changes: Omit<typeof weeklyReviews.$inferInsert, "id" | "relationshipId" | "weekStart">
) =>
  Effect.gen(function* () {
    const tx = yield* Tx;
    yield* tx.run((q) =>
      q
        .insert(weeklyReviews)
        .values({ relationshipId, weekStart, ...changes })
        .onConflictDoUpdate({
          target: [weeklyReviews.relationshipId, weeklyReviews.weekStart],
          set: changes,
        })
    );
    return ok;
  });

/** Keeps what the coach typed. The client learns nothing of it. */
export const saveDraft = (subject: LockedSubject, { weekStart, was, text }: Written) =>
  Effect.gen(function* () {
    const { now, review } = yield* findWeek(subject, weekStart);
    const stored = textOf(review);
    // It was saved before, and the answer was lost.
    if (stored === text) return ok;
    if (stored !== was) return yield* refuse("REVIEW_CHANGED");
    const draft = text === (review?.feedback ?? "") ? null : text;
    return yield* store(subject, weekStart, { draft, updatedAt: now });
  });

/** Publishes the text and closes the week, if it still is what the coach saw. */
export const markReviewed = (
  subject: LockedSubject,
  { weekStart, was, text, version }: Written & { version: string }
) =>
  Effect.gen(function* () {
    const { now, review } = yield* findWeek(subject, weekStart);
    const tx = yield* Tx;
    const seen = yield* tx.run((q) =>
      readSeen(q, subject, { weekStart, now, inOrder: inTurn })
    );
    if (!seen.week.ended) return yield* refuse("WEEK_NOT_ENDED");
    if (seen.version !== version) return yield* refuse("WEEK_CHANGED");
    const stored = textOf(review);
    if (stored !== was && stored !== text) return yield* refuse("REVIEW_CHANGED");
    return yield* store(subject, weekStart, {
      draft: null,
      feedback: text || null,
      reviewedAt: now,
      reopenedAt: null,
      reviewedVersion: version,
      updatedAt: now,
    });
  });

/** Lets the client change the week again. They keep the feedback they have read. */
export const reopenWeek = (subject: LockedSubject, weekStart: string) =>
  Effect.gen(function* () {
    const { now, review } = yield* findWeek(subject, weekStart);
    if (!review || stateOf(review) !== "reviewed") return ok;
    const tx = yield* Tx;
    // Not `store`: Postgres also checks the row that an upsert would insert, and that
    // one has no `reviewed_at`.
    yield* tx.run((q) =>
      q
        .update(weeklyReviews)
        .set({ reopenedAt: now, updatedAt: now })
        .where(eq(weeklyReviews.id, review.id))
    );
    return ok;
  });

/**
 * What the client reads of the week that holds `date`, or of now, and of those before
 * it. No condition here may depend on a draft: not even that there is one may show.
 */
export const listOwnReviews = async (
  db: ReadDatabase,
  own: Membership,
  date: string | null
) => {
  const rows = await db
    .select({
      weekStart: weeklyReviews.weekStart,
      feedback: weeklyReviews.feedback,
      reviewedAt: weeklyReviews.reviewedAt,
    })
    .from(weeklyReviews)
    .where(
      and(
        ofRelationship(own),
        isNotNull(weeklyReviews.reviewedAt),
        date === null ? undefined : lte(weeklyReviews.weekStart, date)
      )
    )
    .orderBy(desc(weeklyReviews.weekStart))
    .limit(FEEDBACK_WEEKS);
  return rows.flatMap(({ reviewedAt, ...row }) => (reviewedAt ? [{ ...row, reviewedAt }] : []));
};
