import { useTranslations } from "use-intl";

import { useLocaleChoice } from "@/components/locale-provider";
import { addDays, weekdayOf } from "@/lib/coaching/weeks";
import { formatDayName, shortWeekdayName } from "@/lib/i18n/format";
import { cn } from "@/lib/utils";

/** The days that can be logged. Each row is one Coaching week. */
export function DayStrip({
  open: { from, to },
  chosen,
  logged,
  unsaved,
  onChoose,
}: {
  open: { from: string; to: string };
  chosen: string;
  logged: ReadonlySet<string>;
  /** Shown too when they are not open any more: what was typed there can be read. */
  unsaved: readonly string[];
  onChoose: (date: string) => void;
}) {
  const t = useTranslations("checkin");
  const { locale } = useLocaleChoice();
  const open: string[] = [];
  for (let date = from; date <= to; date = addDays(date, 1)) open.push(date);
  const days = [...new Set([...open, chosen, ...unsaved])].sort();
  const column = (date: string) => ((weekdayOf(date) - weekdayOf(from) + 7) % 7) + 1;
  return (
    <div role="group" aria-label={t("day")} className="grid grid-cols-7 gap-1">
      {days.map((date) => {
        const isLogged = logged.has(date);
        const isUnsaved = unsaved.includes(date);
        const isChosen = date === chosen;
        return (
          <button
            key={date}
            type="button"
            style={{ gridColumnStart: column(date) }}
            aria-pressed={isChosen}
            aria-label={t("dayState", {
              day: formatDayName(locale, date),
              logged: isLogged ? "yes" : "no",
              unsaved: isUnsaved ? "yes" : "no",
            })}
            onClick={() => onChoose(date)}
            className={cn(
              "flex min-h-14 flex-col items-center justify-center rounded-md border text-xs transition-colors",
              "focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none",
              isChosen ? "border-primary bg-primary text-primary-foreground" : "hover:bg-accent"
            )}
          >
            <span aria-hidden>{shortWeekdayName(locale, weekdayOf(date))}</span>
            <span aria-hidden className="text-base font-semibold">{Number(date.slice(8))}</span>
            <span
              aria-hidden
              className={cn(
                "size-1.5 rounded-full",
                isUnsaved ? "bg-amber-500" : isLogged && (isChosen ? "bg-primary-foreground" : "bg-primary")
              )}
            />
          </button>
        );
      })}
    </div>
  );
}
