"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { useAccount } from "@/hooks/use-account";
import { useCommandSender } from "@/hooks/use-command-sender";
import { useDeviceId } from "@/hooks/use-device-id";
import { ANY_ACCOUNT, listUnsyncedWorkouts } from "@/lib/offline-workouts/store";
import { drainAll } from "@/lib/offline-workouts/sync";
import { api } from "@/lib/trpc";

type State =
  | { type: "idle" }
  | { type: "checking" | "starting"; templateId: string };

/** Start a workout from a template on this device, then open it. */
export function useStartWorkout() {
  const router = useRouter();
  const utils = api.useUtils();
  const send = useCommandSender();
  const deviceId = useDeviceId();
  const { userId } = useAccount();
  const [state, setState] = useState<State>({ type: "idle" });

  const startWorkout = async (templateId: string) => {
    if (!deviceId || state.type !== "idle") return;
    setState({ type: "checking", templateId });
    try {
      // Starting ends the Active workout on the server. Send what is queued
      // here first, or those sets could never be saved.
      await drainAll(
        send,
        (sessionId) => utils.client.session.getById.query({ sessionId }),
        userId
      );
      const current = await utils.session.getCurrent.fetch(undefined, {
        staleTime: 0,
      });
      if (current) {
        // The server says this one is ours, so whatever is queued for it is too.
        const unsynced = await listUnsyncedWorkouts(ANY_ACCOUNT);
        if (unsynced.some(({ sessionId }) => sessionId === current.id)) {
          toast.error(
            `${current.templateName} has changes that did not sync. Open it before starting another workout.`
          );
          return;
        }
        const replace = window.confirm(
          `${current.templateName} is still active. End it and start this workout?`
        );
        if (!replace) return;
      }

      setState({ type: "starting", templateId });
      const session = await utils.client.session.start.mutate({
        templateId,
        deviceId,
      });
      toast.success("Workout started");
      void utils.session.getCurrent.invalidate();
      void utils.session.getHistory.invalidate();
      router.push(`/sessions/${session.id}`);
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Unable to start the workout"
      );
    } finally {
      setState({ type: "idle" });
    }
  };

  return {
    startWorkout,
    canStart: !!deviceId && state.type === "idle",
    /** The template being started, if any. */
    startingId: state.type === "idle" ? null : state.templateId,
  };
}
