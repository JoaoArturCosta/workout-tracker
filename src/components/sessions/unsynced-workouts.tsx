import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { CloudOff } from "lucide-react";
import { useTranslations } from "use-intl";

import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useAccount } from "@/hooks/use-account";
import { useCommandSender } from "@/hooks/use-command-sender";
import { useWorkoutName } from "@/hooks/use-workout-name";
import {
  listUnsyncedWorkouts,
  type StoredWorkout,
} from "@/lib/offline-workouts/store";
import { drainAll } from "@/lib/offline-workouts/sync";
import { onOtherTabChange } from "@/lib/offline-workouts/tabs";
import { api } from "@/lib/trpc";
import { refreshWorkoutReads } from "@/lib/workouts/refresh";

const OTHER_TAB_SEND_MS = 3_000;

/**
 * Sends changes left on this device by earlier workouts, and links to any
 * workout that still has some. Without it, a workout ended offline and never
 * opened again would keep them forever.
 */
export function UnsyncedWorkouts() {
  const t = useTranslations("storedWorkouts");
  const workoutName = useWorkoutName();
  const utils = api.useUtils();
  const send = useCommandSender();
  const { userId, known } = useAccount();
  const [workouts, setWorkouts] = useState<StoredWorkout[]>([]);

  useEffect(() => {
    if (!known) return;
    let cancelled = false;
    const show = async () => {
      const left = await listUnsyncedWorkouts(userId);
      if (!cancelled) setWorkouts(left);
    };
    const sync = async () => {
      const saved = await drainAll(
        send,
        (sessionId) => utils.client.session.getById.query({ sessionId }),
        userId
      );
      if (saved > 0) refreshWorkoutReads(utils);
      await show();
    };
    // Without local storage there is nothing to send or show.
    const run = () => void sync().catch(() => undefined);
    run();
    window.addEventListener("online", run);
    // The tab that made a change also sends it. Give it a moment, so a normal
    // save does not flash here as unsynced.
    let timer: number | undefined;
    const stopListening = onOtherTabChange(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        refreshWorkoutReads(utils);
        void show().catch(() => undefined);
      }, OTHER_TAB_SEND_MS);
    });
    return () => {
      cancelled = true;
      stopListening();
      window.clearTimeout(timer);
      window.removeEventListener("online", run);
    };
  }, [known, send, userId, utils]);

  if (workouts.length === 0) return null;
  return (
    <Card className="border-destructive" data-testid="unsynced-workouts">
      <CardContent className="space-y-3 p-4">
        <p className="flex items-center gap-2 font-semibold">
          <CloudOff className="h-4 w-4" aria-hidden="true" />
          {t("notSynced")}
        </p>
        {workouts.map(({ sessionId, name }) => (
          <div key={sessionId} className="flex items-center justify-between gap-3">
            <span className="text-sm text-muted-foreground">{workoutName(name)}</span>
            <Link to="/sessions/$sessionId" params={{ sessionId }} className={buttonVariants({ variant: "outline", size: "sm" })}>{t("open")}</Link>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
