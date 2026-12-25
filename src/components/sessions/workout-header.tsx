import { Clock, Target } from "lucide-react";
import { useTranslations } from "use-intl";
import { Badge } from "@/components/ui/badge";
import { SessionTimer } from "@/components/sessions/session-timer";
import { useWorkoutName } from "@/hooks/use-workout-name";
import type en from "@/messages/en.json";

export interface WorkoutHeaderProps {
  /** Null in stored copies that have none. */
  name: string | null;
  status: keyof typeof en.workoutStatus;
  completedSets: number;
  totalSets: number;
  startedAt?: Date | string | null;
}

export function WorkoutHeader({
  name,
  status,
  completedSets,
  totalSets,
  startedAt,
}: WorkoutHeaderProps) {
  const t = useTranslations("workout");
  const tStatus = useTranslations("workoutStatus");
  const workoutName = useWorkoutName();
  const ended = status !== "Active";
  return (
    <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between" data-testid="workout-header">
      <div>
        <h1 className="text-2xl font-bold">{workoutName(name)}</h1>
        <div className="flex items-center gap-3 text-sm text-muted-foreground">
          <span className="inline-flex items-center gap-1"><Target className="h-4 w-4" />{t("setsDone", { done: completedSets, total: totalSets })}</span>
          {startedAt && !ended && <span className="inline-flex items-center gap-1"><Clock className="h-4 w-4" /><SessionTimer startTime={String(startedAt)} /></span>}
          <Badge variant={status === "Completed" ? "default" : status === "Partial" ? "secondary" : status === "Discarded" ? "destructive" : "outline"}>{tStatus(status)}</Badge>
        </div>
      </div>
    </header>
  );
}
