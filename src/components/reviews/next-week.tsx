import { Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { useTranslations } from "use-intl";

import { lostAccess } from "@/components/coaching/lost-access";
import { useLocaleChoice } from "@/components/locale-provider";
import { ReadStatus } from "@/components/read-status";
import { nextToReview } from "@/components/reviews/inbox-groups";
import { buttonVariants } from "@/components/ui/button";
import { addDays } from "@/lib/coaching/weeks";
import { FRESH } from "@/lib/fresh";
import { formatPlainRange } from "@/lib/i18n/format";
import { api } from "@/lib/trpc";

/**
 * The next week that needs a look. Show it only after a mark: it reads the inbox when it
 * appears, so the answer knows of that mark.
 */
export function NextWeek(marked: { clientId: string; weekStart: string }) {
  const t = useTranslations("review");
  const { locale } = useLocaleChoice();
  const inbox = api.coach.reviews.inbox.useQuery(undefined, FRESH);
  if (lostAccess(inbox)) return null;
  if (!inbox.data) return inbox.isError ? <ReadStatus what="inbox" query={inbox} /> : null;
  const next = nextToReview(inbox.data, marked);
  if (!next) return null;
  const { clientId, name, weekStart } = next;
  return (
    <Link
      to="/coach/clients/$clientId/weeks/$weekStart"
      params={{ clientId, weekStart }}
      className={buttonVariants({ className: "h-auto w-full whitespace-normal" })}
    >
      <span className="min-w-0 flex-1 text-left break-words">
        {t("next", { name })}{" "}
        <span className="block font-normal">
          {formatPlainRange(locale, weekStart, addDays(weekStart, 6))}
        </span>
      </span>
      <ChevronRight aria-hidden />
    </Link>
  );
}
