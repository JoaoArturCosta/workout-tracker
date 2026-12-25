import { refuse } from "@/test/api";
import { checkinServer } from "@/test/checkins";
import { addDays, weekIndexOf, weekStartOf } from "@/lib/coaching/weeks";
import type { RouterInputs, RouterOutputs } from "@/lib/trpc";

type ReviewWeek = RouterOutputs["coach"]["reviews"]["week"];
type Workout = ReviewWeek["training"]["workouts"][number];
type Reviews = RouterInputs["coach"]["reviews"];

interface Stored {
  draft: string | null;
  feedback: string | null;
  reviewedAt: string | null;
  reopened: boolean;
  version: string | null;
}
const NOTHING: Stored = {
  draft: null,
  feedback: null,
  reviewedAt: null,
  reopened: false,
  version: null,
};

/** One client whose Check-in day is Monday, and what their coach wrote about each week. */
export function reviewedClient({
  name = "Ines Fictícia" as string | null,
  startDate = "2027-01-04",
  /** The date in the time zone of the relationship. */
  today = "2027-02-03",
  ...rest
}: { name?: string | null; startDate?: string } & Parameters<typeof checkinServer>[0] = {}) {
  const checkins = checkinServer({ ...rest, sharedFrom: startDate, today });
  const reviews = new Map<string, Stored>();
  const workouts: Workout[] = [];
  const reviewOf = (weekStart: string) => reviews.get(weekStart) ?? NOTHING;
  const stateOf = ({ draft, reviewedAt, reopened }: Stored) =>
    reviewedAt ? (reopened ? "reopened" : "reviewed") : draft ? "draft" : "none";
  const textOf = ({ draft, feedback }: Stored) => draft ?? feedback ?? "";
  const first = weekStartOf(startDate, 1);
  const current = weekStartOf(today, 1);

  const week = (date: string | null): ReviewWeek => {
    const weekStart = weekStartOf(date ?? today, 1);
    if (weekStart < first || weekStart > current) return refuse(409, "WEEK_NOT_THEIRS");
    const starts = Array.from({ length: 8 }, (_, back) => addDays(weekStart, -7 * back))
      .filter((start) => start >= first)
      .reverse();
    const shown = starts.slice(-2).reverse();
    const done = workouts.filter((workout) => shown.includes(workout.weekStart));
    const seen = checkins.clientWeek(weekStart);
    const last = checkins.clientWeek(addDays(weekStart, -7));
    const version = JSON.stringify([
      seen.days,
      seen.checkin,
      last.days,
      // The page shows no note of that week.
      last.checkin && { ...last.checkin, summary: null },
      done,
    ]);
    const review = reviewOf(weekStart);
    return {
      current,
      first,
      week: seen,
      trend: starts.map((start) => {
        const { checkin, targets, summary } = checkins.clientWeek(start);
        return {
          weekStart: start,
          index: weekIndexOf(start, startDate, 1),
          checkin,
          targets,
          summary,
          review: stateOf(reviewOf(start)),
        };
      }),
      training: {
        weeks: shown.map((start) => ({
          weekStart: start,
          index: weekIndexOf(start, startDate, 1),
        })),
        hasEarlier: false,
        workouts: done,
      },
      review: {
        state: stateOf(review),
        text: textOf(review),
        published: review.feedback,
        reviewedAt: review.reviewedAt,
        changedSince: review.version === null ? null : review.version !== version,
      },
      lastFeedback: reviewOf(addDays(weekStart, -7)).feedback,
      version,
    };
  };

  return {
    ...checkins,
    reviews,
    workouts,
    reviewWeek: week,
    client: { name, email: "someone@people.invalid", startDate, checkinWeekday: 1 },
    saveDraft({ weekStart, was, text }: Reviews["saveDraft"]) {
      const now = reviewOf(weekStart);
      if (textOf(now) === text) return { ok: true };
      if (textOf(now) !== was) return refuse(409, "REVIEW_CHANGED");
      const draft = text === (now.feedback ?? "") ? null : text;
      reviews.set(weekStart, { ...now, draft });
      return { ok: true };
    },
    mark({ weekStart, was, text, version }: Reviews["mark"]) {
      const now = reviewOf(weekStart);
      const seen = week(weekStart);
      if (!seen.week.ended) return refuse(409, "WEEK_NOT_ENDED");
      if (seen.version !== version) return refuse(409, "WEEK_CHANGED");
      if (![was, text].includes(textOf(now))) return refuse(409, "REVIEW_CHANGED");
      reviews.set(weekStart, {
        draft: null,
        feedback: text || null,
        reviewedAt: "2027-02-03T09:00:00.000Z",
        reopened: false,
        version,
      });
      return { ok: true };
    },
    reopen({ weekStart }: Reviews["reopen"]) {
      reviews.set(weekStart, { ...reviewOf(weekStart), reopened: true });
      return { ok: true };
    },
  };
}
export type ReviewedClient = ReturnType<typeof reviewedClient>;

/** What the server answers a coach who has these clients. */
export function reviewHandlers(clients: Record<string, ReviewedClient>) {
  const of = (clientId: string) => clients[clientId] ?? refuse(404, "CLIENT_NOT_FOUND");
  return {
    "coach.clients.get": ({ clientId }: { clientId: string }) => of(clientId).client,
    "coach.reviews.week": ({ clientId, date }: Reviews["week"]) => of(clientId).reviewWeek(date),
    "coach.reviews.saveDraft": (input: Reviews["saveDraft"]) => of(input.clientId).saveDraft(input),
    "coach.reviews.mark": (input: Reviews["mark"]) => of(input.clientId).mark(input),
    "coach.reviews.reopen": (input: Reviews["reopen"]) => of(input.clientId).reopen(input),
  };
}
