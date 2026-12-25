import { Link } from "@tanstack/react-router";
import { useTranslations } from "use-intl";

import { useLocaleChoice } from "@/components/locale-provider";
import type { TrendWeek } from "@/components/reviews/types";
import { formatDayAndMonth, formatDecimal } from "@/lib/i18n/format";
import { cn } from "@/lib/utils";

const CELL = "py-2 pl-2 text-right tabular-nums";

/** The weeks up to this one, the oldest first, each with a link to its review. */
export function TrendTable({
  clientId,
  weekStart,
  trend,
}: {
  clientId: string;
  /** The week on the screen. */
  weekStart: string;
  trend: TrendWeek[];
}) {
  const t = useTranslations("review");
  const { locale } = useLocaleChoice();
  const value = (amount: number | null) =>
    amount === null ? "—" : formatDecimal(locale, amount);
  return (
    <table aria-label={t("trend")} className="w-full text-sm">
      <thead>
        <tr className="border-b text-xs text-muted-foreground">
          <th scope="col" className="py-2 text-left font-normal">{t("weekOf")}</th>
          {(["weight", "steps", "workouts", "review"] as const).map((key) => (
            <th key={key} scope="col" className={cn(CELL, "font-normal")}>{t(key)}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {trend.map(({ weekStart: start, summary, review }) => {
          const isShown = start === weekStart;
          const date = formatDayAndMonth(locale, start);
          return (
            <tr key={start} role="row" className={cn("border-b", isShown && "font-semibold")}>
              <th scope="row" className="py-2 text-left font-[inherit] whitespace-nowrap">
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
              <td className={CELL}>{value(summary.averages.weightKg.average)}</td>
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
