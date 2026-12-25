import { useState } from "react";
import { useTranslations } from "use-intl";

import { TabRefused } from "@/components/coaching/client-refused";
import { lostAccess } from "@/components/coaching/lost-access";
import { ReadStatus } from "@/components/read-status";
import { TrendTable } from "@/components/reviews/trend-table";
import { Button } from "@/components/ui/button";
import { addDays } from "@/lib/coaching/weeks";
import { api } from "@/lib/trpc";

/** The client logs all the time. Health data does not stay after the page is left. */
const FRESH = { staleTime: 0, gcTime: 0, refetchOnWindowFocus: true } as const;

/** The weeks of a client, the newest first. Each leads to its review. */
export function CheckinsTab({ clientId }: { clientId: string }) {
  const t = useTranslations("week");
  // An answer has a week and the seven before it. Null: the one it is now for the client.
  const [dates, setDates] = useState<(string | null)[]>([null]);
  const queries = api.useQueries((api) =>
    dates.map((date) => api.coach.reviews.week({ clientId, date }, FRESH))
  );

  const refused = queries.find(lostAccess);
  if (refused) return <TabRefused clientId={clientId} error={refused.error} />;
  const missing = queries.find(({ data }) => data === undefined);
  const answers = queries.flatMap(({ data }) => data ?? []);
  const weeks = answers.flatMap(({ trend }) => [...trend].reverse());
  const oldest = weeks.at(-1)?.weekStart;
  const hasEarlier = !missing && oldest !== undefined && oldest > answers[0].first;
  return (
    <div className="space-y-4">
      {weeks.length > 0 && <TrendTable label={t("list")} clientId={clientId} weeks={weeks} />}
      {missing && <ReadStatus what="clientCheckins" query={missing} />}
      {hasEarlier && (
        <Button variant="outline" onClick={() => setDates([...dates, addDays(oldest, -7)])}>
          {t("earlier")}
        </Button>
      )}
    </div>
  );
}
