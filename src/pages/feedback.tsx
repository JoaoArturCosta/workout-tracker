import { useState } from "react";
import { useTranslations } from "use-intl";

import { ReviewMeta, ReviewText, useWeekTitle } from "@/components/checkins/own-review";
import { ReadStatus } from "@/components/read-status";
import { SignInRequired } from "@/components/sign-in-required";
import { Button } from "@/components/ui/button";
import { FRESH } from "@/lib/fresh";
import { useSession } from "@/lib/session-client";
import { api } from "@/lib/trpc";

/** All that the coaches of this person published to them. */
export default function FeedbackPage() {
  const t = useTranslations("ownFeedback");
  const session = useSession();
  if (session.status === "unauthenticated") return <SignInRequired>{t("signIn")}</SignInRequired>;
  return (
    <div className="container mx-auto max-w-2xl space-y-6 p-4 sm:p-6">
      <header className="space-y-1">
        <h1 className="text-3xl font-bold">{t("title")}</h1>
        <p className="text-muted-foreground">{t("help")}</p>
      </header>
      {session.status === "authenticated" && <FeedbackList />}
    </div>
  );
}

function FeedbackList() {
  const t = useTranslations("ownFeedback");
  const week = useTranslations("week");
  const titleOf = useWeekTitle();
  // Each answer names the week at which the next one starts. Null: from the newest.
  const [dates, setDates] = useState<(string | null)[]>([null]);
  const queries = api.useQueries((api) =>
    dates.map((date) => api.checkin.reviews({ date }, FRESH))
  );
  // A week that was published since then moves the end of each answer.
  const moved = dates.findIndex((date, at) => {
    const before = queries[at - 1]?.data;
    return before !== undefined && before.earlier !== date;
  });
  if (moved > 0) {
    const from = queries[moved - 1].data?.earlier;
    setDates([...dates.slice(0, moved), ...(from ? [from] : [])]);
  }
  const missing = queries.find(({ data }) => data === undefined);
  const reviews = queries.flatMap(({ data }) => data?.reviews ?? []);
  const earlier = missing ? null : queries.at(-1)?.data?.earlier;
  return (
    <>
      {!missing && reviews.length === 0 && <p>{t("empty")}</p>}
      {reviews.map((review) => (
        <article
          // Two coaches can have reviewed the same week.
          key={`${review.weekStart}/${review.coachName}/${String(review.reviewedAt)}`}
          className="space-y-3 border-t pt-6"
        >
          <header className="space-y-1">
            <h2 className="text-lg font-semibold">{titleOf(review)}</h2>
            <ReviewMeta review={review}>{review.coachName}</ReviewMeta>
          </header>
          <ReviewText review={review} />
        </article>
      ))}
      {missing && <ReadStatus what="feedback" query={missing} />}
      {earlier && (
        <Button variant="outline" onClick={() => setDates([...dates, earlier])}>
          {week("earlier")}
        </Button>
      )}
    </>
  );
}
