import { useTranslations } from "use-intl";

import { useLocaleChoice } from "@/components/locale-provider";
import { Badge } from "@/components/ui/badge";
import { formatDayAndMonth, formatDecimal, formatPlainDate } from "@/lib/i18n/format";
import type { RouterOutputs } from "@/lib/trpc";

type Log = RouterOutputs["coach"]["training"]["log"];
export type Workout = Log["workouts"][number];
type Exercise = Workout["exercises"][number];

/** An exercise done for reps and for time is two rows. */
const rowKey = ({ exerciseId, mode }: Exercise) => `${exerciseId}/${mode}`;

/** The sets of one exercise in each workout of a week, or nothing if none had it. */
export function cell(workouts: Workout[], key: string) {
  const done = workouts.map((workout) => ({
    workout,
    sets: workout.exercises.find((exercise) => rowKey(exercise) === key)?.sets,
  }));
  return done.some(({ sets }) => sets) ? done : [];
}

/** The exercises in the order of the newest workout, under the name each had there. */
export function rowsOf(workouts: Workout[]) {
  const rows = new Map<string, string | null>();
  for (const { exercises } of workouts) {
    for (const exercise of exercises) {
      if (!rows.has(rowKey(exercise))) rows.set(rowKey(exercise), exercise.name);
    }
  }
  return [...rows];
}

/** Writes a set as its load × what was done. */
export function useSetText() {
  const t = useTranslations("trainingLog");
  const { locale } = useLocaleChoice();
  return ({ externalLoadKg, actualReps, actualSeconds }: Exercise["sets"][number]) => {
    const done = actualSeconds === null ? actualReps : t("seconds", { seconds: actualSeconds });
    return `${formatDecimal(locale, externalLoadKg)} × ${done ?? "—"}`;
  };
}

/** One column for each week, the newest first. */
export function Grid({ weeks, workouts }: { weeks: Log["weeks"]; workouts: Workout[] }) {
  const t = useTranslations("trainingLog");
  const status = useTranslations("workoutStatus");
  const { locale } = useLocaleChoice();
  const setText = useSetText();
  const columns = weeks.map((week) => ({
    ...week,
    workouts: workouts.filter(({ weekStart }) => weekStart === week.weekStart),
  }));

  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">{t("howToRead")}</p>
      {/* Only the table moves sideways, and the exercise stays in sight. */}
      <div
        role="region"
        aria-label={t("table")}
        tabIndex={0}
        className="overflow-x-auto rounded-md border"
      >
        <table className="w-full border-collapse text-left text-sm">
          <thead>
            <tr className="border-b align-top">
              <th
                scope="col"
                className="sticky left-0 z-10 w-28 min-w-28 border-r bg-background p-2 font-medium sm:w-48 sm:min-w-48"
              >
                {t("exercise")}
              </th>
              {columns.map((week) => (
                <th key={week.weekStart} scope="col" className="min-w-30 p-2 font-medium whitespace-nowrap">
                  <p>{t("week", { index: week.index })}</p>
                  <p className="text-xs font-normal text-muted-foreground">
                    {t("weekFrom", { date: formatPlainDate(locale, week.weekStart) })}
                  </p>
                  {week.workouts.map((workout) => (
                    <p key={workout.id} className="mt-1 text-xs font-normal">
                      {t("trained", { date: formatDayAndMonth(locale, workout.localDate) })}
                      {workout.status === "Partial" && (
                        <Badge variant="secondary" className="mt-1 flex">
                          {status("Partial")}
                        </Badge>
                      )}
                    </p>
                  ))}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rowsOf(workouts).map(([key, name]) => (
              <tr key={key} className="border-b align-top last:border-b-0">
                <th
                  scope="row"
                  className="sticky left-0 z-10 border-r bg-background p-2 font-medium break-words"
                >
                  {name ?? t("unnamedExercise")}
                </th>
                {columns.map((week) => (
                  <td key={week.weekStart} className="p-2 whitespace-nowrap tabular-nums">
                    {cell(week.workouts, key).map(({ workout, sets }) => (
                      <div key={workout.id} className="not-first:mt-2">
                        {week.workouts.length > 1 && (
                          <p className="text-xs text-muted-foreground">
                            {formatDayAndMonth(locale, workout.localDate)}
                          </p>
                        )}
                        {sets?.map((set) => <p key={set.setNumber}>{setText(set)}</p>)}
                        {!sets && <p>—</p>}
                      </div>
                    ))}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
