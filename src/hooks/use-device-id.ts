"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";

import { getDeviceId } from "@/lib/offline-workouts/db";

/** This device's stable ID, or null until local storage was read. */
export function useDeviceId(): string | null {
  const [deviceId, setDeviceId] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    getDeviceId()
      .then((id) => { if (!cancelled) setDeviceId(id); })
      .catch((error: Error) => toast.error(error.message));
    return () => { cancelled = true; };
  }, []);
  return deviceId;
}
