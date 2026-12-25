import { Link } from "@tanstack/react-router";
import { useTranslations } from "use-intl";

import { useLocaleChoice } from "@/components/locale-provider";
import type { TrendWeek } from "@/components/reviews/types";
import { formatDayAndMonth, formatDecimal, formatWeightAverage } from "@/lib/i18n/format";
import { cn } from "@/lib/utils";

const CELL = "py-2 pl-2 text-right tabular-nums";

/** Some weeks of a client in numbers, each with a link to its review. */
export function TrendTable({
  label,
  clientId,
  weeks,
  weekStart,
}: {
  label: string;
  clientId: string;
  weeks: TrendWeek[];
  /** The week that is on the screen already. */
  weekStart?: string;
}) {
  const t = useTranslations("review");
  const { locale } = useLocaleChoice();
  const value = (amount: number | null) =>
    amount === null ? "—" : formatDecimal(locale, amount);
  return (
    <table aria-label={label} className="w-full text-sm">
      <thead>
        <tr className="border-b text-xs text-muted-foreground">
          <th scope="col" className="py-2 text-left font-normal">{t("weekOf")}</th>
          {(["weight", "calories", "steps", "workouts", "review"] as const).map((key) => (
            <th key={key} scope="col" className={cn(CELL, "font-normal")}>{t(key)}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {weeks.map(({ weekStart: start, summary, review }) => {
          const isShown = start === weekStart;
          const date = formatDayAndMonth(locale, start);
          const weight = summary.averages.weightKg.average;
          return (
            <tr key={start} role="row" className={cn("border-b", isShown && "font-semibold")}>
              <th scope="row" className={cn("py-2 text-left whitespace-nowrap", !isShown && "font-normal")}>
                {isShown ? (
                  date
                ) : (
                  <Link
                    to="/coach/clients/$clientId/weeks/$weekStart"
                    params={{ clientId, weekStart: start }}
                    className="underline underline-offset-4"
                  >
                    {date}
                  </Link>
                )}
              </th>
              <td className={CELL}>{weight === null ? "—" : formatWeightAverage(locale, weight)}</td>
              <td className={CELL}>{value(summary.averages.caloriesKcal.average)}</td>
              <td className={CELL}>{value(summary.averages.steps.average)}</td>
              <td className={CELL}>{value(summary.workouts)}</td>
              <td className={CELL}>{t(`state.${review}`)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
