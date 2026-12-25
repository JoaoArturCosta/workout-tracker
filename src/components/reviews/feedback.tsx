import { Link } from "@tanstack/react-router";
import { useTranslations } from "use-intl";

import { useLocaleChoice } from "@/components/locale-provider";
import type { ReviewWeek } from "@/components/reviews/types";
import { Button } from "@/components/ui/button";
import { addDays } from "@/lib/coaching/weeks";
import { formatDate, formatPlainDate } from "@/lib/i18n/format";

const LINK = "underline underline-offset-4";

/** What the coach wrote about the week, and what they do next. */
export function Feedback({ clientId, answer }: { clientId: string; answer: ReviewWeek }) {
  const t = useTranslations("review");
  const { locale } = useLocaleChoice();
  const { current, week, review, lastFeedback } = answer;
  const { weekStart } = week;
  const nextWeek = addDays(weekStart, 7);
  // Targets can change for the current week and the one after it, and for no other.
  const targets = nextWeek > current ? nextWeek : current;
  return (
    <aside aria-label={t("feedback")} className="space-y-4 text-sm lg:sticky lg:top-6">
      {lastFeedback && (
        <section aria-label={t("lastFeedback")} className="space-y-1">
          <h2 className="font-semibold">{t("lastFeedback")}</h2>
          <p className="break-words whitespace-pre-wrap text-muted-foreground">{lastFeedback}</p>
        </section>
      )}
      <section className="space-y-2">
        <h2 className="font-semibold">{t("feedback")}</h2>
        {review.text ? (
          <p className="break-words whitespace-pre-wrap">{review.text}</p>
        ) : (
          <p className="text-muted-foreground">{t("noFeedback")}</p>
        )}
        {review.reviewedAt && (
          <p>{t("markedOn", { date: formatDate(locale, new Date(review.reviewedAt)) })}</p>
        )}
        {review.changedSince && <p role="status">{t("changedSince")}</p>}
        {!week.ended && (
          <>
            <Button className="w-full" disabled>{t("mark")}</Button>
            <p className="text-muted-foreground">
              {t("notEnded", { date: formatPlainDate(locale, addDays(weekStart, 6)) })}
            </p>
          </>
        )}
      </section>
      <p className="flex flex-wrap gap-x-4 gap-y-2">
        <Link
          to="/coach/clients/$clientId"
          params={{ clientId }}
          search={{ tab: "profile", targets }}
          className={LINK}
        >
          {t("targetsFrom", { date: formatPlainDate(locale, targets) })}
        </Link>
        <Link
          to="/coach/clients/$clientId"
          params={{ clientId }}
          search={{ tab: "programme" }}
          className={LINK}
        >
          {t("programme")}
        </Link>
      </p>
    </aside>
  );
}
