import { Link } from "@tanstack/react-router";
import { ClipboardCheck } from "lucide-react";
import { useTranslations } from "use-intl";

import { isLogged } from "@/components/checkins/is-logged";
import { lostAccess } from "@/components/coaching/lost-access";
import { ReadStatus } from "@/components/read-status";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useCoachingStatus } from "@/hooks/use-coaching-status";
import { useDeviceDate } from "@/hooks/use-device-date";
import { api } from "@/lib/trpc";

/** Home's way to the check-in, for a person with a coach. */
export function CheckinCard() {
  const t = useTranslations("checkin");
  const [device] = useDeviceDate();
  const coached = Boolean(useCoachingStatus().data?.relationship);
  const query = api.checkin.week.useQuery(
    { date: device, today: device },
    // Health data does not stay in memory after the page is left.
    { enabled: coached, staleTime: 0, gcTime: 0 }
  );
  if (!coached || lostAccess(query)) return null;
  const today = query.data?.days.find(({ localDate }) => localDate === query.data.today);
  return (
    <Card>
      <CardHeader>
        <CardTitle role="heading" aria-level={2} className="flex items-center gap-2">
          <ClipboardCheck className="h-5 w-5" />
          {t("title")}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {query.data ? (
          <p>{today && isLogged(today) ? t("todayLogged") : t("todayNotLogged")}</p>
        ) : (
          <ReadStatus what="checkin" query={query} />
        )}
        <Link to="/check-in" className={buttonVariants({ size: "sm" })}>
          {t("open")}
        </Link>
      </CardContent>
    </Card>
  );
}
