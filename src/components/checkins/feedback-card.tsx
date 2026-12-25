import { Link } from "@tanstack/react-router";
import { MessageSquareText } from "lucide-react";
import { useTranslations } from "use-intl";

import { OpenedAgain, ReviewMeta, ReviewText, useWeekTitle } from "@/components/checkins/own-review";
import { wasCoached } from "@/components/coaching/coach-card";
import { ReadStatus } from "@/components/read-status";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useCoachingStatus } from "@/hooks/use-coaching-status";
import { FRESH } from "@/lib/fresh";
import { api } from "@/lib/trpc";

/**
 * Home's way to what the coaches of a person published. They keep it after the
 * coaching ended, so this does not ask for a coach. Most people never had one, so a
 * failure says something only to those who are known to.
 */
export function FeedbackCard({ userId }: { userId: string }) {
  const t = useTranslations("ownFeedback");
  const titleOf = useWeekTitle();
  const relationship = useCoachingStatus().data?.relationship;
  const query = api.checkin.reviews.useQuery({ date: null }, FRESH);

  if (!query.data) {
    const isKnown = Boolean(relationship) || wasCoached(userId);
    return isKnown ? <ReadStatus what="feedback" query={query} /> : null;
  }
  const { reviews, latest, newCount } = query.data;
  if (!latest) return null;
  if (newCount === 0) {
    return (
      <p className="text-sm">
        <Link to="/feedback" className="inline-flex items-center gap-2 underline underline-offset-4">
          <MessageSquareText className="h-4 w-4" />
          {t("fromYourCoach")}
        </Link>
      </p>
    );
  }
  // The card can be about the text of another week. Their check-in offers only the last
  // ended one, so there is one at most, and it is among the newest.
  const opened = latest.canChange ? null : reviews.find((one) => one.isNew && one.canChange);
  return (
    <Card>
      <CardHeader>
        <CardTitle role="heading" aria-level={2} className="flex items-center gap-2 leading-snug">
          <MessageSquareText className="h-5 w-5 shrink-0" />
          <span className="min-w-0 break-words">{t("from", { coach: latest.coachName })}</span>
        </CardTitle>
        <ReviewMeta review={latest}>{titleOf(latest)}</ReviewMeta>
      </CardHeader>
      <CardContent className="space-y-4">
        <ReviewText review={latest} isCut />
        {opened && <OpenedAgain week={opened} />}
        <Link to="/feedback" className={buttonVariants({ size: "sm" })}>
          {newCount === 1 ? t("read") : t("readNew", { count: newCount })}
        </Link>
      </CardContent>
    </Card>
  );
}
