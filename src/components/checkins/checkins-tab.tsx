import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useTranslations } from "use-intl";

import { DAY_FIELDS, isLogged } from "@/components/checkins/is-logged";
import { WeekNumbers, type ClientWeek } from "@/components/checkins/week-numbers";
import { TabRefused } from "@/components/coaching/client-refused";
import { lostAccess } from "@/components/coaching/lost-access";
import { useFieldText } from "@/components/coaching/profile-fields";
import { ValueList } from "@/components/coaching/value-list";
import { useLocaleChoice } from "@/components/locale-provider";
import { ReadStatus } from "@/components/read-status";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DAY_LIMITS, WEEKLY_LIMITS } from "@/lib/coaching/limits";
import { addDays } from "@/lib/coaching/weeks";
import {
  formatDate,
  formatDayName,
  formatPlainRange,
  formatTime,
} from "@/lib/i18n/format";
import { api } from "@/lib/trpc";

/** The client logs all the time. Health data does not stay after the page is left. */
const FRESH = { staleTime: 0, gcTime: 0 } as const;

/** What a client logged, one Coaching week at a time. The coach only reads it. */
export function CheckinsTab({ clientId }: { clientId: string }) {
  const t = useTranslations("week");
  const { locale } = useLocaleChoice();
  // The first day of the chosen week. Null: the one it is now for the client.
  const [chosen, setChosen] = useState<string | null>(null);
  const current = api.coach.checkins.week.useQuery({ clientId, date: null }, FRESH);
  const other = api.coach.checkins.week.useQuery(
    { clientId, date: chosen },
    { ...FRESH, enabled: chosen !== null }
  );
  const startDate = api.coach.clients.get.useQuery({ clientId }).data?.startDate;

  const refused = [current, other].find(lostAccess);
  if (refused) return <TabRefused clientId={clientId} error={refused.error} />;
  if (!current.data) return <ReadStatus what="clientCheckins" query={current} />;

  const now = current.data.weekStart;
  const weekStart = chosen ?? now;
  const shown = chosen === null ? current : other;
  const isFirst = startDate !== undefined && weekStart <= startDate;
  const open = (date: string) => setChosen(date < now ? date : null);
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">
          {t("title", { range: formatPlainRange(locale, weekStart, addDays(weekStart, 6)) })}
        </h2>
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={isFirst}
            onClick={() => open(addDays(weekStart, -7))}
          >
            <ChevronLeft />
            {t("before")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={weekStart >= now}
            onClick={() => open(addDays(weekStart, 7))}
          >
            {t("after")}
            <ChevronRight />
          </Button>
        </div>
      </div>
      {shown.data ? (
        <Week week={shown.data} ended={weekStart < now} />
      ) : (
        <ReadStatus what="clientCheckins" query={shown} />
      )}
    </div>
  );
}

function Week({ week, ended }: { week: ClientWeek; ended: boolean }) {
  const t = useTranslations("week");
  const { locale } = useLocaleChoice();
  const changedAt = week.changedAt && new Date(week.changedAt);
  return (
    <>
      {changedAt && (
        <p className="text-sm text-muted-foreground">
          {t("changed", {
            date: formatDate(locale, changedAt),
            time: formatTime(locale, changedAt),
          })}
        </p>
      )}
      <Card>
        <CardHeader>
          <CardTitle role="heading" aria-level={3}>{t("numbers")}</CardTitle>
        </CardHeader>
        <CardContent>
          <WeekNumbers week={week} ended={ended} />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle role="heading" aria-level={3}>{t("weekly")}</CardTitle>
        </CardHeader>
        <CardContent>
          {week.checkin ? (
            <ValueList limits={WEEKLY_LIMITS} values={week.checkin} blank="—" />
          ) : (
            <p className="text-sm">{t("notSent")}</p>
          )}
        </CardContent>
      </Card>
      <Days days={week.days.filter(isLogged)} />
    </>
  );
}

/**
 * A table, and on a phone one block for each day, so that nothing scrolls
 * sideways. The roles are written out because such a block is no table to a browser.
 */
function Days({ days }: Pick<ClientWeek, "days">) {
  const t = useTranslations("week");
  const text = useFieldText();
  const { locale } = useLocaleChoice();
  const name = (field: (typeof DAY_FIELDS)[number]) =>
    field === "steps" ? t("steps") : text.name(field);
  return (
    <Card>
      <CardHeader>
        <CardTitle role="heading" aria-level={3}>{t("dayList")}</CardTitle>
      </CardHeader>
      <CardContent>
        {days.length === 0 ? (
          <p className="text-sm">{t("noDayLogged")}</p>
        ) : (
          <table role="table" aria-label={t("dayList")} className="block w-full text-sm md:table">
            <thead role="rowgroup" className="sr-only md:not-sr-only md:table-header-group">
              <tr role="row">
                <th role="columnheader" className="pb-2 text-left font-normal text-muted-foreground">
                  {t("day")}
                </th>
                {DAY_FIELDS.map((field) => (
                  <th
                    key={field}
                    role="columnheader"
                    className="pb-2 pl-3 text-right font-normal text-muted-foreground"
                  >
                    {name(field)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody role="rowgroup" className="block divide-y md:table-row-group">
              {days.map((day) => (
                <tr
                  key={day.localDate}
                  role="row"
                  className="grid grid-cols-2 gap-x-6 gap-y-1 py-3 md:table-row"
                >
                  <th role="rowheader" className="col-span-2 text-left font-medium md:py-2">
                    {formatDayName(locale, day.localDate)}
                  </th>
                  {DAY_FIELDS.map((field) => (
                    <td
                      key={field}
                      role="cell"
                      className="flex flex-wrap justify-between gap-x-2 tabular-nums md:table-cell md:py-2 md:pl-3 md:text-right md:whitespace-nowrap"
                    >
                      <span aria-hidden className="text-muted-foreground md:hidden">{name(field)}</span>
                      <span className="ml-auto">{text.value(field, DAY_LIMITS[field], day[field]) ?? "—"}</span>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </CardContent>
    </Card>
  );
}
