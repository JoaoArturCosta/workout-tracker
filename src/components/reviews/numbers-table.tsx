import type { ReactNode } from "react";
import { useTranslations } from "use-intl";

import { useFieldText } from "@/components/coaching/profile-fields";
import { useLocaleChoice } from "@/components/locale-provider";
import type { ReviewWeek, TrendWeek } from "@/components/reviews/types";
import { differenceOf, type ComparedField } from "@/lib/checkins/summary";
import { DAY_LIMITS } from "@/lib/coaching/limits";
import { formatDecimal, formatDifference } from "@/lib/i18n/format";
import { cn } from "@/lib/utils";

const COMPARED = [
  "caloriesKcal",
  "proteinG",
  "carbsG",
  "fatG",
  "sleepHours",
] as const satisfies readonly ComparedField[];

interface Row {
  name: string;
  /** How many days have a value, for an average. */
  days?: number;
  now: number | null;
  before: number | null;
  change: number | null;
  target: number | null;
  /** From the target. Null: there is none, or it is too early to say. */
  difference: number | null;
  isBelow?: boolean;
  decimals: number;
}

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
  week: { summary, targets, ended },
  before,
}: {
  week: ReviewWeek["week"];
  before: TrendWeek | undefined;
}) {
  const t = useTranslations("review");
  const text = useFieldText();
  const { locale } = useLocaleChoice();
  const last = before?.summary;

  /** A total can still reach its target until the week has ended. */
  const verdict = (met: boolean | null, difference: number | null) =>
    met || (met === false && ended)
      ? { difference, isBelow: !met }
      : { difference: null };

  const steps = summary.averages.steps;
  const cardio = summary.cardioMinutes.total;
  const lastSteps = last?.averages.steps.average ?? null;
  const lastCardio = last?.cardioMinutes.total ?? null;
  const target = (name: keyof NonNullable<typeof targets>) => targets?.[name] ?? null;
  const rows: Row[] = [
    {
      name: text.label("weightKg"),
      days: summary.averages.weightKg.days,
      now: summary.averages.weightKg.average,
      before: last?.averages.weightKg.average ?? null,
      // Of the averages before they are rounded, so not the difference of the two shown.
      change: summary.weightChangeKg,
      target: null,
      difference: null,
      decimals: DAY_LIMITS.weightKg.decimals,
    },
    ...COMPARED.map((name) => {
      const { average: now, days } = summary.averages[name];
      const then = last?.averages[name].average ?? null;
      return {
        name: text.label(name),
        days,
        now,
        before: then,
        change: differenceOf(name, now, then),
        target: target(name),
        difference: summary.fromTarget[name],
        decimals: DAY_LIMITS[name].decimals,
      };
    }),
    {
      name: text.label("steps"),
      days: steps.days,
      now: steps.average,
      before: lastSteps,
      change: differenceOf("steps", steps.average, lastSteps),
      target: target("steps"),
      ...verdict(summary.met.steps, differenceOf("steps", steps.average, target("steps"))),
      decimals: 0,
    },
    {
      name: text.label("cardioMinutesWeek"),
      now: cardio,
      before: lastCardio,
      change: differenceOf("cardioMinutes", cardio, lastCardio),
      target: target("cardioMinutesWeek"),
      ...verdict(
        summary.met.cardio,
        differenceOf("cardioMinutes", cardio, target("cardioMinutesWeek"))
      ),
      decimals: 0,
    },
    {
      name: text.label("workoutsWeek"),
      now: summary.workouts,
      before: last?.workouts ?? null,
      change: last ? summary.workouts - last.workouts : null,
      target: target("workoutsWeek"),
      ...verdict(summary.met.workouts, summary.workouts - (target("workoutsWeek") ?? 0)),
      decimals: 0,
    },
  ];

  const value = (amount: number | null) =>
    amount === null ? "—" : formatDecimal(locale, amount);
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
          {head(t("change"), CHANGE)}
          {head(t("target"), "col-start-4 row-start-1")}
          {head(t("difference"), DIFFERENCE)}
        </tr>
      </thead>
      <tbody role="rowgroup" className="block divide-y border-y md:table-row-group">
        {rows.map((row) => (
          <tr key={row.name} role="row" className={ROW}>
            <th role="rowheader" className="row-span-2 text-left font-normal">
              {row.name}{" "}
              {row.days !== undefined && row.days > 0 && row.days < 7 && (
                <span className="block text-xs text-muted-foreground md:inline">
                  {t("ofSevenDays", { count: row.days })}
                </span>
              )}
            </th>
            <td role="cell" className={cn(CELL, "font-semibold")}>{value(row.now)}</td>
            <td role="cell" className={cn(CELL, "text-muted-foreground")}>{value(row.before)}</td>
            <td role="cell" className={cn(CELL, CHANGE)}>
              {difference(row.change, row.decimals)}
            </td>
            <td role="cell" className={cn(CELL, "col-start-4 row-start-1")}>{value(row.target)}</td>
            <td
              role="cell"
              className={cn(CELL, DIFFERENCE, "whitespace-nowrap", row.isBelow && "text-destructive")}
            >
              {row.isBelow
                ? t("below", { difference: difference(row.difference, row.decimals) ?? "" })
                : difference(row.difference, row.decimals)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
