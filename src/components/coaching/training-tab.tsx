import { useState } from "react";
import { useTranslations } from "use-intl";

import { TabRefused } from "@/components/coaching/client-refused";
import { lostAccess } from "@/components/coaching/lost-access";
import { Grid } from "@/components/coaching/training-grid";
import { ReadStatus } from "@/components/read-status";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { addDays } from "@/lib/coaching/weeks";
import { api, type RouterOutputs } from "@/lib/trpc";

type Log = RouterOutputs["coach"]["training"]["log"];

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
