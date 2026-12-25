import { Fragment, type ReactNode } from "react";
import { useTranslations } from "use-intl";

import { useFieldText } from "@/components/coaching/profile-fields";
import { useLocaleChoice } from "@/components/locale-provider";
import { Changed } from "@/components/reviews/changed";
import { numberId, type NumberCell } from "@/components/reviews/changes";
import { numbersOf, type NumberName } from "@/components/reviews/numbers";
import type { ReviewWeek, TrendWeek } from "@/components/reviews/types";
import { DAY_LIMITS } from "@/lib/coaching/limits";
import { formatDecimal, formatDifference, formatWeightAverage } from "@/lib/i18n/format";
import { cn } from "@/lib/utils";

const DECIMALS: Record<NumberName, number> = {
  weightKg: DAY_LIMITS.weightKg.decimals,
  caloriesKcal: DAY_LIMITS.caloriesKcal.decimals,
  proteinG: DAY_LIMITS.proteinG.decimals,
  carbsG: DAY_LIMITS.carbsG.decimals,
  fatG: DAY_LIMITS.fatG.decimals,
  sleepHours: DAY_LIMITS.sleepHours.decimals,
  steps: 0,
  cardioMinutesWeek: 0,
  workoutsWeek: 0,
};

// On a phone a row is a grid of two lines: the change goes under the week before, and
// the difference under the target. The roles are written out because such a row is no
// table row to a browser.
const ROW =
  "grid grid-cols-[minmax(0,1fr)_3.75rem_4.25rem_5.25rem] gap-x-2 py-2 md:table-row";
const CELL = "text-right tabular-nums md:py-2 md:pl-3";
const CHANGE = "col-start-3 text-xs md:text-sm";
const DIFFERENCE = "col-start-4 text-xs md:text-sm";

/** The averages and totals of a week beside the week before it and the targets. */
export function NumbersTable({
  week,
  before,
}: {
  week: ReviewWeek["week"];
  before: TrendWeek | undefined;
}) {
  const t = useTranslations("review");
  const text = useFieldText();
  const { locale } = useLocaleChoice();
  const value = (name: NumberName, amount: number | null) => {
    if (amount === null) return "—";
    return name === "weightKg"
      ? formatWeightAverage(locale, amount)
      : formatDecimal(locale, amount);
  };
  const difference = (amount: number | null, decimals: number) =>
    amount === null ? null : formatDifference(locale, amount, decimals);
  const head = (label: string, className?: string): ReactNode => (
    <th role="columnheader" className={cn(CELL, "font-normal md:pt-0", className)}>
      {label}
    </th>
  );
  return (
    <table role="table" aria-label={t("thisWeek")} className="block w-full text-sm md:table">
      <thead role="rowgroup" className="block text-xs text-muted-foreground md:table-header-group">
        <tr role="row" className={ROW}>
          <th role="columnheader" className="row-span-2 text-left font-normal">
            <span className="sr-only">{t("measure")}</span>
          </th>
          {head(t("thisWeek"))}
          {head(t("lastWeek"))}
          {head(t("change"), "col-start-3")}
          {head(t("target"), "col-start-4 row-start-1")}
          {head(t("difference"), "col-start-4")}
        </tr>
      </thead>
      <tbody role="rowgroup" className="block divide-y border-y md:table-row-group">
        {numbersOf(week, before).map((row) => {
          const decimals = DECIMALS[row.name];
          const hasNote = row.name === "weightKg" && row.change !== null;
          const mark = (cell: NumberCell, content: ReactNode) => (
            <Changed id={numberId(row.name, cell)}>{content}</Changed>
          );
          return (
            <Fragment key={row.name}>
              <tr role="row" className={cn(ROW, hasNote && "border-b-0")}>
                <th role="rowheader" className="row-span-2 text-left font-normal">
                  {text.label(row.name)}{" "}
                  {row.days !== undefined && row.days > 0 && row.days < 7 && (
                    <span className="block text-xs text-muted-foreground md:inline">
                      {t("ofSevenDays", { count: row.days })}
                    </span>
                  )}
                </th>
                <td role="cell" className={cn(CELL, "font-semibold")}>
                  {mark("now", value(row.name, row.now))}
                </td>
                <td role="cell" className={cn(CELL, "text-muted-foreground")}>
                  {mark("before", value(row.name, row.before))}
                </td>
                <td role="cell" className={cn(CELL, CHANGE)}>
                  {mark("change", difference(row.change, decimals))}
                </td>
                <td role="cell" className={cn(CELL, "col-start-4 row-start-1")}>
                  {mark("target", value(row.name, row.target))}
                </td>
                <td
                  role="cell"
                  className={cn(CELL, DIFFERENCE, "whitespace-nowrap", row.isBelow && "text-destructive")}
                >
                  {mark(
                    "difference",
                    row.isBelow && row.difference !== null
                      ? t("below", { difference: value(row.name, Math.abs(row.difference)) })
                      : difference(row.difference, decimals)
                  )}
                </td>
              </tr>
              {hasNote && (
                <tr role="row" className="block md:table-row">
                  <td
                    role="cell"
                    colSpan={6}
                    className="block pb-2 text-xs text-muted-foreground md:table-cell"
                  >
                    {t("weightChangeHelp")}
                  </td>
                </tr>
              )}
            </Fragment>
          );
        })}
      </tbody>
    </table>
  );
}
