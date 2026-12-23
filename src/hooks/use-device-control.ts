"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";

import { describeDevice } from "@/lib/device-label";
import { ANY_ACCOUNT, readLocalWorkout } from "@/lib/offline-workouts/store";
import { api } from "@/lib/trpc";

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
  const [state, setState] = useState<ControlChange>("idle");

  // A device must be registered before it can receive control.
  useEffect(() => {
    if (!register || !deviceId) return;
    client.device.register
      .mutate({ deviceId, label: describeDevice(navigator) })
      .catch((error: Error) => toast.error(error.message));
  }, [client, deviceId, register]);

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
      toast.error(
        error instanceof Error ? error.message : "Unable to change control"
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
      run("handing-off", "Controller handed off", async () => {
        const { snapshot, queue } = await readLocalWorkout(
          sessionId,
          ANY_ACCOUNT
        );
        if (!snapshot || !deviceId) throw new Error("The workout has not loaded");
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
      run("taking-over", "This device now controls the workout", async () => {
        if (!deviceId) throw new Error("The workout has not loaded");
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
