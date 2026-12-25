import { useTranslations } from "use-intl";

import { cell, rowsOf, useSetText, type Workout } from "@/components/coaching/training-grid";
import { Changed } from "@/components/reviews/changed";
import { setsId, workoutsIn } from "@/components/reviews/changes";
import { useLocaleChoice } from "@/components/locale-provider";
import { Badge } from "@/components/ui/badge";
import { formatDayAndMonth } from "@/lib/i18n/format";
import { cn } from "@/lib/utils";

// The week before stands on the left, as time runs, and on a phone below this one.
const COLUMNS = [
  { key: "thisWeek", order: "md:order-3" },
  { key: "lastWeek", order: "md:order-2" },
] as const;
const ROW = "grid gap-x-4 gap-y-1 py-2 md:grid-cols-3";

/** What the client lifted in a week and in the one before it, exercise by exercise. */
export function TrainingTable({
  weekStart,
  workouts,
}: {
  weekStart: string;
  /** Of the two weeks, the newest first. */
  workouts: Workout[];
}) {
  const t = useTranslations("review");
  const log = useTranslations("trainingLog");
  const status = useTranslations("workoutStatus");
  const setText = useSetText();
  const { locale } = useLocaleChoice();
  if (workouts.length === 0) return <p className="text-sm">{t("noTraining")}</p>;

  const columns = COLUMNS.map(({ key, order }) => ({
    label: t(key),
    order,
    column: key,
    workouts: workoutsIn(key, weekStart, workouts),
  }));
  return (
    <div className="space-y-3 text-sm">
      <dl className="flex flex-wrap gap-x-6 gap-y-2">
        {columns.map(({ label, order, workouts: done }) => (
          <div key={label} className={cn("flex flex-wrap items-center gap-1.5", order)}>
            <dt className="text-muted-foreground">{label}</dt>
            {done.length === 0 && <dd>{t("noWorkouts")}</dd>}
            {[...done].reverse().map((workout) => {
              const date = formatDayAndMonth(locale, workout.localDate);
              return (
                <dd key={workout.id}>
                  <Badge variant="outline">
                    {workout.status === "Partial"
                      ? t("partial", { date, status: status("Partial") })
                      : date}
                  </Badge>
                </dd>
              );
            })}
          </div>
        ))}
      </dl>
      <table role="table" aria-label={t("training")} className="block w-full">
        <thead role="rowgroup" className="sr-only md:not-sr-only md:block">
          <tr role="row" className={cn(ROW, "text-xs text-muted-foreground")}>
            <th role="columnheader" className="text-left font-normal">{log("exercise")}</th>
            {columns.map(({ label, order }) => (
              <th key={label} role="columnheader" className={cn("text-left font-normal", order)}>
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody role="rowgroup" className="block divide-y border-y">
          {rowsOf(workouts).map(([key, name]) => (
            <tr key={key} role="row" className={ROW}>
              <th role="rowheader" className="min-w-0 text-left font-medium break-words md:font-normal">
                {name ?? log("unnamedExercise")}
              </th>
              {columns.map(({ label, order, column, workouts: inWeek }) => {
                const done = cell(inWeek, key).filter(({ sets }) => sets);
                return (
                  <td key={label} role="cell" className={cn("flex min-w-0 gap-x-3", order)}>
                    <span aria-hidden className="w-24 shrink-0 text-muted-foreground md:hidden">
                      {label}
                    </span>
                    <div className="min-w-0">
                      <Changed id={setsId(key, column)}>
                        {done.length === 0 && (
                          <span className="text-muted-foreground">{t("notDone")}</span>
                        )}
                        {done.map(({ workout, sets }) => (
                          <span key={workout.id} className="flex flex-wrap gap-x-3 tabular-nums">
                            {done.length > 1 && (
                              <span className="text-muted-foreground">
                                {formatDayAndMonth(locale, workout.localDate)}
                              </span>
                            )}
                            {sets?.map((set) => (
                              <span key={set.setNumber} className="whitespace-nowrap">
                                {setText(set)}
                              </span>
                            ))}
                          </span>
                        ))}
                      </Changed>
                    </div>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
