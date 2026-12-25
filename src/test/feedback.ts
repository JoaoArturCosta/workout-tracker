import type { RouterOutputs } from "@/lib/trpc";

type OwnReview = RouterOutputs["checkin"]["reviews"]["reviews"][number];

/** What a coach published about one week, as its client reads it. */
export const ownReview = (values: Partial<OwnReview> = {}): OwnReview => ({
  weekStart: "2027-01-25",
  feedback: "Good week. Drink more water.",
  reviewedAt: "2027-02-01T12:00:00.000Z",
  coachName: "Rui Fictício",
  canChange: false,
  isNew: false,
  ...values,
});
