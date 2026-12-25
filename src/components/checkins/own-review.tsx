import { Link } from "@tanstack/react-router";
import { useTranslations } from "use-intl";

import { useLocaleChoice } from "@/components/locale-provider";
import { Badge } from "@/components/ui/badge";
import { addDays } from "@/lib/coaching/weeks";
import { formatDate, formatPlainRange } from "@/lib/i18n/format";
import type { RouterOutputs } from "@/lib/trpc";
import { cn } from "@/lib/utils";

export type OwnReview = RouterOutputs["checkin"]["reviews"]["reviews"][number];

const useWeekRange = () => {
  const { locale } = useLocaleChoice();
  return ({ weekStart }: OwnReview) => formatPlainRange(locale, weekStart, addDays(weekStart, 6));
};

/** The name of the week that a review is about. */
export function useWeekTitle() {
  const t = useTranslations("ownFeedback");
  const rangeOf = useWeekRange();
  return (review: OwnReview) => t("week", { range: rangeOf(review) });
}

/** Some words about it, and when the coach published it. "New" ends by itself. */
export function ReviewMeta({ review, children }: { review: OwnReview; children: string }) {
  const t = useTranslations("ownFeedback");
  const { locale } = useLocaleChoice();
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
      <span className="min-w-0 break-words">
        {[children, formatDate(locale, new Date(review.reviewedAt))].join(" · ")}
      </span>
      {review.isNew && <Badge>{t("new")}</Badge>}
    </p>
  );
}

/** What the coach wrote, and what the client can do now. */
export function ReviewText({ review, isCut = false }: { review: OwnReview; isCut?: boolean }) {
  const t = useTranslations("ownFeedback");
  return (
    <>
      {review.feedback === null ? (
        <p className="text-muted-foreground">{t("noComment")}</p>
      ) : (
        <p className={cn("break-words whitespace-pre-wrap", isCut && "line-clamp-3")}>
          {review.feedback}
        </p>
      )}
      {review.canChange && <OpenedAgain />}
    </>
  );
}

/** That the client can correct a week. Name it where the text around is about another. */
export function OpenedAgain({ week }: { week?: OwnReview }) {
  const t = useTranslations("ownFeedback");
  const checkin = useTranslations("checkin");
  const rangeOf = useWeekRange();
  return (
    <p>
      {week ? t("reopenedWeek", { range: rangeOf(week) }) : t("reopened")}{" "}
      <Link to="/check-in" className="underline underline-offset-4">
        {checkin("open")}
      </Link>
    </p>
  );
}
