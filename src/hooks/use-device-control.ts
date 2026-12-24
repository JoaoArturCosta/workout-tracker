import { useEffect, useState } from "react";
import { useTranslations } from "use-intl";
import { toast } from "@/components/ui/toast";

import { useReportFailure } from "@/hooks/use-report-failure";
import { describeDevice } from "@/lib/device-label";
import { failureKey } from "@/lib/i18n/failure-key";
import { LocalWorkoutError } from "@/lib/offline-workouts/local-error";
import { ANY_ACCOUNT, readLocalWorkout } from "@/lib/offline-workouts/store";
import { api } from "@/lib/trpc";

const notLoaded = () =>
  new LocalWorkoutError("NOT_LOADED", "The workout has not loaded");

export type ControlChange = "idle" | "handing-off" | "taking-over";

/** Move control of a workout to or from this device. */
export function useDeviceControl({
  sessionId,
  deviceId,
  register,
  refresh,
}: {
  sessionId: string;
  deviceId: string | null;
  /** True once signed in with the workout Active. */
  register: boolean;
  refresh: () => Promise<void>;
}) {
  const { client } = api.useUtils();
  const t = useTranslations("deviceControl");
  const report = useReportFailure();
  const [state, setState] = useState<ControlChange>("idle");

  // A device must be registered before it can receive control.
  useEffect(() => {
    if (!register || !deviceId) return;
    client.device.register
      .mutate({ deviceId, label: describeDevice(navigator) })
      .catch((error: unknown) => report(failureKey(error)));
  }, [client, deviceId, register, report]);

  const run = async (
    next: ControlChange,
    success: string,
    action: () => Promise<unknown>
  ) => {
    if (state !== "idle") return;
    setState(next);
    try {
      await action();
      toast.success(success);
    } catch (error) {
      report(
        failureKey(error, {
          fallback: "controlFailed",
          overrides: { STALE_CONTROLLER: "controlMoved" },
        })
      );
    } finally {
      // Another device may have won, so read the result either way.
      await refresh().catch(() => undefined);
      setState("idle");
    }
  };

  return {
    state,
    handOff: (nextDeviceId: string) =>
      run("handing-off", t("handedOff"), async () => {
        const { snapshot, queue } = await readLocalWorkout(
          sessionId,
          ANY_ACCOUNT
        );
        if (!snapshot || !deviceId) throw notLoaded();
        await client.device.handoff.mutate({
          sessionId,
          currentDeviceId: deviceId,
          nextDeviceId,
          controllerEpoch: snapshot.controllerEpoch,
          acknowledgedRevision: snapshot.revision,
          pendingOperationCount: queue.length,
        });
      }),
    takeOver: () =>
      run("taking-over", t("tookOver"), async () => {
        if (!deviceId) throw notLoaded();
        await client.device.register.mutate({ deviceId });
        // The copy here may be the stale one that is being replaced.
        const latest = await client.session.getById.query({ sessionId });
        await client.device.replaceLostDevice.mutate({
          sessionId,
          nextDeviceId: deviceId,
          controllerEpoch: latest.controllerEpoch,
          confirmUnsyncedDataLoss: true,
        });
      }),
  };
}
