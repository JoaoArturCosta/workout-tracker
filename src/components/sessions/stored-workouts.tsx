import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Play } from "lucide-react";
import { useTranslations } from "use-intl";

import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { UnsyncedWorkouts } from "@/components/sessions/unsynced-workouts";
import { useAccount } from "@/hooks/use-account";
import { useDeviceId } from "@/hooks/use-device-id";
import { useWorkoutName } from "@/hooks/use-workout-name";
import {
  adoptServer,
  dropReplacedWorkouts,
  findStoredActiveWorkout,
  type StoredWorkout,
} from "@/lib/offline-workouts/store";
import { useSession } from "@/lib/session-client";
import { api } from "@/lib/trpc";

/**
 * The workouts on this device that need the athlete: those with unsaved
 * changes and, while the server can't say, the one that was still Active.
 */
export function StoredWorkouts() {
  const t = useTranslations("storedWorkouts");
  const workoutName = useWorkoutName();
  const { status } = useSession();
  const { userId, known } = useAccount();
  const deviceId = useDeviceId();
  const current = api.session.getCurrent.useQuery(undefined, {
    enabled: status === "authenticated",
  });
  const [stored, setStored] = useState<StoredWorkout | null>(null);
  const serverSilent =
    status === "unauthenticated" ||
    current.isError ||
    (current.data === undefined && current.fetchStatus === "paused");

  // Keep the stored copy right while the server can still be asked.
  const { data, dataUpdatedAt } = current;
  useEffect(() => {
    if (status !== "authenticated" || !userId || data === undefined) return;
    const update = async () => {
      if (data) await adoptServer(data);
      await dropReplacedWorkouts(userId, data?.id ?? null, dataUpdatedAt);
    };
    void update().catch(() => undefined);
  }, [data, dataUpdatedAt, status, userId]);

  useEffect(() => {
    if (!known || !deviceId || !serverSilent) return;
    let cancelled = false;
    findStoredActiveWorkout(userId, deviceId)
      .then((found) => { if (!cancelled) setStored(found); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [deviceId, known, serverSilent, userId]);

  return (
    <>
      <UnsyncedWorkouts />
      {serverSilent && stored && (
        <Card className="border-orange-200 bg-orange-50">
          <CardContent className="flex flex-col justify-between gap-3 p-4 sm:flex-row sm:items-center">
            <div>
              <p className="font-semibold">{t("activeWorkout")}</p>
              <p className="text-sm text-muted-foreground">
                {t("savedHere", { name: workoutName(stored.name) })}
              </p>
            </div>
            <Link to="/sessions/$sessionId" params={{ sessionId: stored.sessionId }} className={buttonVariants()}>
                <Play className="h-4 w-4" />
                {t("resume")}
              </Link>
          </CardContent>
        </Card>
      )}
    </>
  );
}
