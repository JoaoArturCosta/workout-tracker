import { clientCanChange } from "@/lib/checkins/window";
import { targetsInForce } from "@/lib/coaching/targets";
import { addDays, firstWeekWith, localDateIn } from "@/lib/coaching/weeks";
import type { Database } from "@/lib/db";
import type { ReadOrder } from "@/server/effect/reads";
import { listSubjects, type Coach, type Subject } from "./access";
import { listAllDays, listAllWeeklies, listOlderWeeklies } from "./checkins";
import type { InboxWeek } from "./outputs";
import { listAllTargets, relationshipOf } from "./profiles";
import {
  daysOf,
  isComparable,
  listAllReviews,
  stateOf,
  TREND_WEEKS,
  versionOf,
  weeksOf,
  type StoredWeek,
} from "./reviews";
import { listWorkouts } from "./training";

// What a coach has to look at, of all their Active clients at once. A week that ended
// stays here until the coach marks it, however old it is, so that none is forgotten.
// Nothing stores that a marked week changed: this compares it on every read, with the
// digest of the review screen, so that the two cannot disagree.

type ReadDatabase = Pick<Database, "select">;
type ListedSubject = Awaited<ReturnType<typeof listSubjects>>[number];

/**
 * How many of the last ended weeks are compared with what the coach marked, as many as
 * the review screen shows at once. A change of an older one shows only on that screen.
 */
const COMPARED_WEEKS = TREND_WEEKS;

/** Whether the coach has to do something about it. */
const needsLook = ({ status }: InboxWeek) => status !== "waiting" && status !== "reviewed";

/** The first days of the ended weeks that the coach sees, the newest first. */
const endedWeeks = (subject: Subject, now: Date) => {
  const { current, first } = weeksOf(subject, now);
  const weeks: string[] = [];
  for (let start = addDays(current, -7); start >= first; start = addDays(start, -7)) {
    weeks.push(start);
  }
  return weeks;
};

/** What was read for all of them. Each client's part is picked from it by their own ids. */
interface Stored {
  days: Awaited<ReturnType<typeof listAllDays>>;
  weeklies: Awaited<ReturnType<typeof listAllWeeklies>>;
  olderWeeklies: Awaited<ReturnType<typeof listOlderWeeklies>>;
  targets: Awaited<ReturnType<typeof listAllTargets>>;
  reviews: Awaited<ReturnType<typeof listAllReviews>>;
  workouts: Awaited<ReturnType<typeof listWorkouts>>;
}

/** Of one client: the newest week that needs a look, and the older ones that do. */
const rowOf = ({ subject, name, acceptedAt }: ListedSubject, stored: Stored, now: Date) => {
  const relationshipId = relationshipOf(subject);
  const own = <R extends { relationshipId: string }>(rows: R[]) =>
    rows.filter((row) => row.relationshipId === relationshipId);
  const days = stored.days.filter(({ userId }) => userId === subject.athleteId);
  const weeklies = own(stored.weeklies);
  const olderSent = own(stored.olderWeeklies);
  const targets = own(stored.targets);
  const reviews = own(stored.reviews);
  const workouts = stored.workouts.get(subject.athleteId) ?? [];

  const { current, first } = weeksOf(subject, now);
  const accepted = localDateIn(subject.timeZone, acceptedAt);

  const storedWeek = (weekStart: string): StoredWeek => ({
    weekStart,
    days: days.filter(
      ({ localDate }) => weekStart <= localDate && localDate < addDays(weekStart, 7)
    ),
    checkin: weeklies.find((row) => row.weekStart === weekStart) ?? null,
    targets: targetsInForce(targets, weekStart),
  });

  /** Whether the review screen would show other numbers than those that were marked. */
  const isChanged = (week: StoredWeek, marked: string | null) => {
    if (marked === null || !isComparable(marked)) return false;
    const weekBefore = addDays(week.weekStart, -7);
    const version = versionOf(
      { relationshipId, since: subject.since },
      {
        week,
        before: storedWeek(weekBefore),
        workouts: workouts.filter(({ weekStart }) =>
          [week.weekStart, weekBefore].includes(weekStart)
        ),
      }
    );
    return version !== marked;
  };

  const listed = endedWeeks(subject, now).flatMap((weekStart, index): InboxWeek[] => {
    const review = reviews.find((row) => row.weekStart === weekStart);
    const week = storedWeek(weekStart);
    const state = stateOf(review);
    const isRead = index < COMPARED_WEEKS;
    const isSent = week.checkin !== null || olderSent.some((row) => row.weekStart === weekStart);
    // A start date can lie before the day they accepted. Nobody waits for a week that
    // ended before it, unless something is left of it from an earlier period.
    const isEarlier = weekStart < firstWeekWith(accepted);
    if (isEarlier && !isSent && state === "none") return [];

    const statusOf = (): InboxWeek["status"] => {
      if (review && state === "reviewed") {
        if (isRead && isChanged(week, review.reviewedVersion)) return "changed";
        // Also a text that was taken out: the client still reads the one before.
        return review.draft === null ? "reviewed" : "unpublished";
      }
      // The coach waits for them, as long as they can still do it.
      const reopenedAt = review?.reopenedAt;
      const saves = [...week.days, ...(week.checkin ? [week.checkin] : [])];
      const answered = reopenedAt
        ? saves.some(({ updatedAt }) => updatedAt > reopenedAt)
        : isSent;
      return !answered && clientCanChange(weekStart, current) ? "waiting" : "ready";
    };
    return [
      {
        weekStart,
        status: statusOf(),
        checkin: isSent,
        daysLogged: isRead ? daysOf(week).length : null,
        draft: Boolean(review?.draft),
        reopened: state === "reopened",
      },
    ];
  });

  const [needed, ...older] = listed.filter(needsLook);
  // Only the last week that ended can wait for its client. If it was marked, it says
  // that the client is up to date.
  const waiting = listed.find(({ status }) => status === "waiting") ?? null;
  const done = listed.find(({ weekStart }) => weekStart === addDays(current, -7)) ?? null;
  const week = needed ?? waiting ?? done;
  return {
    clientId: subject.athleteId,
    name,
    firstWeekEnds: week ? null : addDays(current > first ? current : first, 6),
    week,
    older,
    newer: needed ? waiting : null,
  };
};

export const readInbox = async (
  db: ReadDatabase,
  coach: Coach,
  { now, inOrder }: { now: Date; inOrder: ReadOrder }
) => {
  const clients = await listSubjects(db, coach);
  const subjects = clients.map(({ subject }) => subject);
  const spans = subjects.map((subject) => {
    const { current } = weeksOf(subject, now);
    return {
      subject,
      // With the week before the oldest, which the coach compared it with.
      from: addDays(current, -7 * (COMPARED_WEEKS + 1)),
      to: addDays(current, -1),
    };
  });
  const [days, weeklies, olderWeeklies, targets, reviews, workouts] = await inOrder(
    () => listAllDays(db, spans),
    () => listAllWeeklies(db, spans),
    () => listOlderWeeklies(db, spans),
    () => listAllTargets(db, subjects),
    () => listAllReviews(db, subjects),
    () => listWorkouts(db, spans)
  );
  const stored = { days, weeklies, olderWeeklies, targets, reviews, workouts };
  return clients.map((client) => rowOf(client, stored, now));
};
