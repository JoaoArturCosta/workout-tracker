"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { getDeviceId } from "@/lib/offline-workouts/db";
import { api } from "@/lib/trpc";

/** Start a workout from a template on this device, then open it. */
export function useStartWorkout() {
  const router = useRouter();
  const utils = api.useUtils();
  const [deviceId, setDeviceId] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    void getDeviceId()
      .then((id) => { if (!cancelled) setDeviceId(id); })
      .catch((error: Error) => toast.error(error.message));
    return () => { cancelled = true; };
  }, []);

  const start = api.session.start.useMutation({
    onSuccess: (session) => {
      toast.success("Workout started");
      void utils.session.getCurrent.invalidate();
      void utils.session.getHistory.invalidate();
      router.push(`/sessions/${session.id}`);
    },
    onError: (error) => toast.error(error.message),
  });

  return {
    startWorkout: (templateId: string) => {
      if (deviceId) start.mutate({ templateId, deviceId });
    },
    canStart: !!deviceId && !start.isPending,
    isStarting: start.isPending,
  };
}
