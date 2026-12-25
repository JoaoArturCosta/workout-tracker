import { isOffered } from "@/lib/checkins/window";
import { targetsInForce } from "@/lib/coaching/targets";
import { addDays, localDateIn } from "@/lib/coaching/weeks";
import type { Database } from "@/lib/db";
import type { ReadOrder } from "@/server/effect/reads";
import { listSubjects, type Coach, type Subject } from "./access";
import { listAllDays, listAllWeeklies } from "./checkins";
import type { InboxWeek } from "./outputs";
import { listAllTargets, relationshipOf } from "./profiles";
import {
  daysOf,
  listAllReviews,
  stateOf,
  TREND_WEEKS,
  weeksOf,
  type StoredWeek,
} from "./reviews";

// What a coach has to look at, of all their Active clients at once. A week that ended
// stays here until the coach marks it, however old it is, so that none is forgotten.

type ReadDatabase = Pick<Database, "select">;
type ListedSubject = Awaited<ReturnType<typeof listSubjects>>[number];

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
  targets: Awaited<ReturnType<typeof listAllTargets>>;
  reviews: Awaited<ReturnType<typeof listAllReviews>>;
}

/** Of one client: the newest week that needs a look, and the older ones that do. */
const rowOf = ({ subject, name, acceptedAt }: ListedSubject, stored: Stored, now: Date) => {
  const relationshipId = relationshipOf(subject);
  const own = <R extends { relationshipId: string }>(rows: R[]) =>
    rows.filter((row) => row.relationshipId === relationshipId);
  const days = stored.days.filter(({ userId }) => userId === subject.athleteId);
  const weeklies = own(stored.weeklies);
  const targets = own(stored.targets);
  const reviews = own(stored.reviews);

  const { current, first } = weeksOf(subject, now);
  const today = localDateIn(subject.timeZone, now);
  const accepted = localDateIn(subject.timeZone, acceptedAt);

  const storedWeek = (weekStart: string): StoredWeek => ({
    weekStart,
    days: days.filter(
      ({ localDate }) => weekStart <= localDate && localDate < addDays(weekStart, 7)
    ),
    checkin: weeklies.find((row) => row.weekStart === weekStart) ?? null,
    targets: targetsInForce(targets, weekStart),
  });

  const listed = endedWeeks(subject, now).flatMap((weekStart, index): InboxWeek[] => {
    const review = reviews.find((row) => row.weekStart === weekStart);
    const week = storedWeek(weekStart);
    const state = stateOf(review);
    // A start date can lie before the day they accepted. Nobody waits for a week that
    // ended before it, unless something is left of it from an earlier period.
    const isEarlier = addDays(weekStart, 6) < accepted;
    if (isEarlier && !week.checkin && state === "none") return [];

    const statusOf = (): InboxWeek["status"] => {
      if (state === "reviewed") return "reviewed";
      // The coach waits for them, as long as they can still do it.
      const reopenedAt = review?.reopenedAt;
      const saves = [...week.days, ...(week.checkin ? [week.checkin] : [])];
      const answered = reopenedAt
        ? saves.some(({ updatedAt }) => updatedAt > reopenedAt)
        : week.checkin !== null;
      const canAnswer = isOffered(weekStart, today, subject.checkinWeekday);
      return !answered && canAnswer ? "waiting" : "ready";
    };
    return [
      {
        weekStart,
        status: statusOf(),
        checkin: week.checkin !== null,
        daysLogged: index < TREND_WEEKS ? daysOf(week).length : null,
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
      from: addDays(current, -7 * TREND_WEEKS),
      to: addDays(current, -1),
    };
  });
  const [days, weeklies, targets, reviews] = await inOrder(
    () => listAllDays(db, spans),
    () => listAllWeeklies(db, subjects),
    () => listAllTargets(db, subjects),
    () => listAllReviews(db, subjects)
  );
  return clients.map((client) => rowOf(client, { days, weeklies, targets, reviews }, now));
};
