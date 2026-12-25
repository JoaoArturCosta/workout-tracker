import { useState } from "react";
import { useTranslations } from "use-intl";

import { TabRefused } from "@/components/coaching/client-refused";
import { lostAccess } from "@/components/coaching/lost-access";
import { useLocaleChoice } from "@/components/locale-provider";
import { ReadStatus } from "@/components/read-status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { addDays } from "@/lib/coaching/weeks";
import { formatDayAndMonth, formatDecimal, formatPlainDate } from "@/lib/i18n/format";
import { api, type RouterOutputs } from "@/lib/trpc";

type Log = RouterOutputs["coach"]["training"]["log"];
type Workout = Log["workouts"][number];
type Exercise = Workout["exercises"][number];

const oldestWeek = (log: Log) => log.weeks.at(-1)?.weekStart;

/** What a client trained since the start date, one template at a time. */
export function TrainingTab({ clientId }: { clientId: string }) {
  const t = useTranslations("trainingLog");
  // One request for each step back in time. Null asks for the newest weeks.
  const [untils, setUntils] = useState<(string | null)[]>([null]);
  const [picked, setPicked] = useState<string | null>(null);
  const programme = api.coach.programme.list.useQuery({ clientId }, { staleTime: 0 });
  const logs = api.useQueries((ask) =>
    untils.map((until) => ask.coach.training.log({ clientId, until }, { staleTime: 0 }))
  );

  const refused = [programme, ...logs].find(lostAccess);
  if (refused) return <TabRefused clientId={clientId} error={refused.error} />;
  const newest = logs[0].data;
  if (!programme.data) return <ReadStatus what="programme" query={programme} />;
  if (!newest) return <ReadStatus what="training" query={logs[0]} />;
  if (newest.weeks.length === 0) return <p>{t("noWeeks")}</p>;
  if (programme.data.length === 0) return <p>{t("noTemplates")}</p>;

  // Only pages that follow each other: a week that begins while this is open
  // moves the first one, and a week in between must not go missing unseen.
  const pages = [newest];
  for (const { data } of logs.slice(1)) {
    const next = addDays(oldestWeek(pages[pages.length - 1])!, -7);
    if (data?.weeks[0]?.weekStart !== next) break;
    pages.push(data);
  }
  const last = pages[pages.length - 1];
  const waiting = logs.slice(1).find(({ data }) => !data);

  const templateId =
    picked ??
    newest.workouts[0]?.templateId ??
    (programme.data.find(({ archivedAt }) => !archivedAt) ?? programme.data[0]).id;
  const workouts = pages
    .flatMap((page) => page.workouts)
    .filter((workout) => workout.templateId === templateId);

  return (
    <div className="space-y-4 pt-2">
      <div className="space-y-2">
        <Label htmlFor="training-template">{t("template")}</Label>
        <Select
          id="training-template"
          className="max-w-full"
          options={programme.data.map(({ id, name, archivedAt }) => ({
            value: id,
            label: archivedAt ? t("archivedTemplate", { name }) : name,
          }))}
          value={templateId}
          onValueChange={setPicked}
        />
      </div>
      {workouts.length > 0 ? (
        <Grid weeks={pages.flatMap((page) => page.weeks)} workouts={workouts} />
      ) : (
        <p className="text-sm text-muted-foreground">{t("noWorkouts")}</p>
      )}
      {waiting && <ReadStatus what="training" query={waiting} />}
      {last.hasEarlier && !waiting && (
        <Button
          variant="outline"
          onClick={() =>
            setUntils([...untils.slice(0, pages.length), addDays(oldestWeek(last)!, -1)])
          }
        >
          {t("earlier")}
        </Button>
      )}
    </div>
  );
}

/** An exercise done for reps and for time is two rows. */
const rowKey = ({ exerciseId, mode }: Exercise) => `${exerciseId}/${mode}`;

/** The sets of one exercise in each workout of a week, or nothing if none had it. */
function cell(workouts: Workout[], key: string) {
  const done = workouts.map((workout) => ({
    workout,
    sets: workout.exercises.find((exercise) => rowKey(exercise) === key)?.sets,
  }));
  return done.some(({ sets }) => sets) ? done : [];
}

function Grid({ weeks, workouts }: { weeks: Log["weeks"]; workouts: Workout[] }) {
  const t = useTranslations("trainingLog");
  const status = useTranslations("workoutStatus");
  const { locale } = useLocaleChoice();
  // In the order of the newest workout, and under the name it had there.
  const rows = new Map<string, string | null>();
  for (const { exercises } of workouts) {
    for (const exercise of exercises) {
      if (!rows.has(rowKey(exercise))) rows.set(rowKey(exercise), exercise.name);
    }
  }
  const columns = weeks.map((week) => ({
    ...week,
    workouts: workouts.filter(({ weekStart }) => weekStart === week.weekStart),
  }));
  const setText = ({ externalLoadKg, actualReps, actualSeconds }: Exercise["sets"][number]) => {
    const done = actualSeconds === null ? actualReps : t("seconds", { seconds: actualSeconds });
    return `${formatDecimal(locale, externalLoadKg)} × ${done ?? "—"}`;
  };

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
            {[...rows].map(([key, name]) => (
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
