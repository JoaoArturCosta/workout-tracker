import { and, asc, desc, eq, gt, inArray, isNotNull, lte, sql } from "drizzle-orm";

import { clientCanChange } from "@/lib/checkins/window";
import { firstWeekWith, localDateIn, weekStartOf } from "@/lib/coaching/weeks";
import type { Database } from "@/lib/db";
import { coachingRelationships, coachProfiles, weeklyReviews } from "@/lib/db/schema";
import type { ReadOrder } from "@/server/effect/reads";
import type { Received } from "./access";
import type { OwnReview, OwnReviewsOutput } from "./outputs";

// What the coaches of one person published to them. The person keeps it: the start date
// and the end limit what a coach sees, not this. No condition here may depend on a
// draft, because the person must not even learn that there is one. See ADR 0018.

type ReadDatabase = Pick<Database, "select">;

/** How many marked weeks one answer holds. */
const FEEDBACK_WEEKS = 12;
const NEW_FOR_DAYS = 7;

/** `until` is a date in the newest week to read, or null for all of them. */
const selectPublished = (
  db: ReadDatabase,
  received: Received[],
  { until, newSince }: { until: string | null; newSince: Date }
) =>
  db
    .select({
      relationshipId: weeklyReviews.relationshipId,
      weekStart: weeklyReviews.weekStart,
      feedback: weeklyReviews.feedback,
      // The condition below leaves out a week that was never marked.
      reviewedAt: sql<Date>`${weeklyReviews.reviewedAt}`.mapWith(weeklyReviews.reviewedAt),
      reopenedAt: weeklyReviews.reopenedAt,
      coachName: coachProfiles.displayName,
      isNew: sql<boolean>`${gt(weeklyReviews.reviewedAt, newSince)}`,
      /** Of all that this finds, before a limit. */
      newCount: sql<number>`(count(*) filter (where ${gt(weeklyReviews.reviewedAt, newSince)}) over ())::int`,
    })
    .from(weeklyReviews)
    .innerJoin(coachingRelationships, eq(coachingRelationships.id, weeklyReviews.relationshipId))
    .innerJoin(coachProfiles, eq(coachProfiles.userId, coachingRelationships.coachId))
    .where(
      and(
        inArray(
          weeklyReviews.relationshipId,
          received.map(({ relationshipId }) => relationshipId)
        ),
        isNotNull(weeklyReviews.reviewedAt),
        until === null ? undefined : lte(weeklyReviews.weekStart, until)
      )
    );
type Published = Awaited<ReturnType<typeof selectPublished>>[number];

/** Whether their check-in offers the week, now that the coach opened it again. */
const canChange = (from: Received, { weekStart, reopenedAt }: Published, now: Date) =>
  from.isActive &&
  reopenedAt !== null &&
  weekStart >= firstWeekWith(from.since) &&
  clientCanChange(weekStart, weekStartOf(localDateIn(from.timeZone, now), from.checkinWeekday));

/** The newest week first, from the one that holds `date` back, or from now. */
export const readFeedback = async (
  db: ReadDatabase,
  received: Received[],
  { date, now, inOrder }: { date: string | null; now: Date; inOrder: ReadOrder }
): Promise<OwnReviewsOutput> => {
  if (received.length === 0) return { reviews: [], earlier: null, latest: null, newCount: 0 };
  const newSince = new Date(now.getTime() - NEW_FOR_DAYS * 86_400_000);
  const [rows, [latest]] = await inOrder(
    () =>
      selectPublished(db, received, { until: date, newSince })
        .orderBy(
          desc(weeklyReviews.weekStart),
          // Two coaches can have marked one week.
          desc(weeklyReviews.reviewedAt),
          asc(weeklyReviews.relationshipId)
        )
        .limit(FEEDBACK_WEEKS + 1),
    // A mark without a word does not cover a text that is still new.
    () =>
      selectPublished(db, received, { until: null, newSince })
        .orderBy(
          desc(sql`${and(isNotNull(weeklyReviews.feedback), gt(weeklyReviews.reviewedAt, newSince))}`),
          desc(weeklyReviews.reviewedAt),
          desc(weeklyReviews.weekStart),
          asc(weeklyReviews.relationshipId)
        )
        .limit(1)
  );
  const shown = (row: Published): OwnReview => {
    const { weekStart, feedback, reviewedAt, coachName, isNew, relationshipId } = row;
    const from = received.find((one) => one.relationshipId === relationshipId)!;
    return {
      weekStart,
      feedback,
      reviewedAt,
      coachName,
      canChange: canChange(from, row, now),
      isNew,
    };
  };
  // Pages begin at a week, so one that does not fit whole is left for the next page.
  const next = rows.at(FEEDBACK_WEEKS)?.weekStart ?? null;
  return {
    reviews: rows.filter(({ weekStart }) => next === null || weekStart > next).map(shown),
    earlier: next,
    latest: latest ? shown(latest) : null,
    newCount: latest?.newCount ?? 0,
  };
};
