import { useTranslations } from "use-intl";

import { DAY_FIELDS } from "@/components/checkins/is-logged";
import { useFieldText } from "@/components/coaching/profile-fields";
import { useLocaleChoice } from "@/components/locale-provider";
import { Changed } from "@/components/reviews/changed";
import { dayId } from "@/components/reviews/changes";
import type { ReviewWeek } from "@/components/reviews/types";
import { DAY_LIMITS } from "@/lib/coaching/limits";
import { addDays, weekdayOf } from "@/lib/coaching/weeks";
import { formatDayName, shortWeekdayName } from "@/lib/i18n/format";

/**
 * Every day of the week that the coach sees, also those without an entry. A table, and
 * on a phone one block for each day. The roles are written out because such a block is
 * no table to a browser.
 */
export function DaysTable({
  week: { weekStart, days },
  startDate,
}: {
  week: ReviewWeek["week"];
  startDate: string;
}) {
  const t = useTranslations("week");
  const review = useTranslations("review");
  const text = useFieldText();
  const { locale } = useLocaleChoice();
  const name = (field: (typeof DAY_FIELDS)[number]) =>
    field === "steps" ? t("steps") : text.name(field);
  /** For a phone, where it stands in a quarter of the screen. */
  const shortName = (field: (typeof DAY_FIELDS)[number]) =>
    field === "carbsG" ? review("carbsShort") : name(field);
  const dates = [0, 1, 2, 3, 4, 5, 6]
    .map((day) => addDays(weekStart, day))
    .filter((date) => date >= startDate);
  return (
    <table role="table" aria-label={t("dayList")} className="block w-full text-sm md:table">
      <thead role="rowgroup" className="sr-only md:not-sr-only md:table-header-group">
        <tr role="row" className="text-xs text-muted-foreground">
          <th role="columnheader" className="pb-2 text-left font-normal">{t("day")}</th>
          {DAY_FIELDS.map((field) => (
            <th key={field} role="columnheader" className="pb-2 pl-3 text-right align-bottom font-normal">
              {name(field)}
            </th>
          ))}
        </tr>
      </thead>
      <tbody role="rowgroup" className="block divide-y border-y md:table-row-group">
        {dates.map((date) => {
          const day = days.find(({ localDate }) => localDate === date);
          return (
            <tr key={date} role="row" className="grid grid-cols-4 gap-x-3 gap-y-1 py-2 md:table-row">
              <th
                role="rowheader"
                aria-label={formatDayName(locale, date)}
                className="col-span-4 text-left font-medium whitespace-nowrap md:py-2"
              >
                {shortWeekdayName(locale, weekdayOf(date))} {Number(date.slice(8))}
              </th>
              {DAY_FIELDS.map((field) => (
                <td
                  key={field}
                  role="cell"
                  className="min-w-0 tabular-nums md:py-2 md:pl-3 md:text-right md:whitespace-nowrap"
                >
                  <span aria-hidden className="block truncate text-xs text-muted-foreground md:hidden">
                    {shortName(field)}
                  </span>
                  <Changed id={dayId(date, field)}>
                    {text.value(field, DAY_LIMITS[field], day?.[field] ?? null) ?? "—"}
                  </Changed>
                </td>
              ))}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
