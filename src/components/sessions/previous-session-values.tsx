import { History } from "lucide-react";
import { useTranslations } from "use-intl";
import { useSetResult } from "@/components/sessions/use-set-result";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { api } from "@/lib/trpc";
import type { PriorSetValues } from "@/lib/types";

interface PreviousSessionValuesProps {
  templateId: string;
  exerciseId: string;
  mode?: "Reps" | "Duration" | string;
  setNumber?: number;
  prior?: PriorSetValues | null;
}

export function PreviousSessionValues({ templateId, exerciseId, mode, setNumber = 1, prior }: PreviousSessionValuesProps) {
  const t = useTranslations("priorSets");
  const describeResult = useSetResult();
  const normalizedMode = mode === "Duration" ? "Duration" : "Reps";
  const { data: queriedPrior } = api.session.getPriorSetValues.useQuery({ templateId, exerciseId, mode: normalizedMode, setNumber }, { enabled: prior === undefined });
  const values = prior === undefined ? queriedPrior : prior;

  return (
    <Card>
      <CardHeader><CardTitle className="flex items-center gap-2 text-lg"><History className="h-4 w-4" />{t("title")}</CardTitle></CardHeader>
      <CardContent>
        {!values ? <p className="py-4 text-center text-sm text-muted-foreground">{t("none")}</p> : (
          <div className="flex items-center justify-between text-sm">
            <div><p className="font-medium">{t("set", { number: setNumber })}</p><p className="text-xs text-muted-foreground">{describeResult({ mode: normalizedMode, externalLoadKg: values.externalLoadKg, value: normalizedMode === "Duration" ? values.actualSeconds : values.actualReps, rpe: values.rpe })}</p></div>
            <Badge variant="secondary">{t("mostRecent")}</Badge>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
