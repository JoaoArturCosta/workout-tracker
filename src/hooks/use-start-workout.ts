import { useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useConfirm } from "@/components/ui/confirm";
import { toast } from "@/components/ui/toast";

import { useAccount } from "@/hooks/use-account";
import { useCommandSender } from "@/hooks/use-command-sender";
import { useDeviceId } from "@/hooks/use-device-id";
import {
  adoptServer,
  ANY_ACCOUNT,
  dropReplacedWorkouts,
  listUnsyncedWorkouts,
} from "@/lib/offline-workouts/store";
import { drainAll } from "@/lib/offline-workouts/sync";
import { api } from "@/lib/trpc";
import { refreshWorkoutReads } from "@/lib/workouts/refresh";

type State =
  | { type: "idle" }
  | { type: "checking" | "starting"; templateId: string };

/** Start a workout from a template on this device, then open it. */
export function useStartWorkout() {
  const navigate = useNavigate();
  const confirm = useConfirm();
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
        const hasUnsynced = async () => {
          const unsynced = await listUnsyncedWorkouts(ANY_ACCOUNT);
          if (!unsynced.some(({ sessionId }) => sessionId === current.id)) {
            return false;
          }
          toast.error(
            `${current.templateName} has changes that did not sync. Open it before starting another workout.`
          );
          return true;
        };
        if (await hasUnsynced()) return;
        const replace = await confirm({
          title: `${current.templateName} is still active`,
          description: "End it and start this workout?",
          confirmLabel: "End and start",
        });
        if (!replace) return;
        // Another tab may have changed it while the question was open.
        if (await hasUnsynced()) return;
      }

      setState({ type: "starting", templateId });
      const session = await utils.client.session.start.mutate({
        templateId,
        deviceId,
      });
      // Stored before it opens, so losing the connection now loses nothing.
      // Without storage the workout page explains the problem.
      await adoptServer(session)
        .then(() => dropReplacedWorkouts(session.userId, session.id, Date.now()))
        .catch(() => undefined);
      toast.success("Workout started");
      refreshWorkoutReads(utils);
      void navigate({
        to: "/sessions/$sessionId",
        params: { sessionId: session.id },
      });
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
