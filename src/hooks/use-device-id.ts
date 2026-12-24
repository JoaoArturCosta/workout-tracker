import { useEffect, useState } from "react";

import { useReportFailure } from "@/hooks/use-report-failure";
import { failureKey } from "@/lib/i18n/failure-key";
import { getDeviceId } from "@/lib/offline-workouts/db";

/** This device's stable ID, or null until local storage was read. */
export function useDeviceId(): string | null {
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const report = useReportFailure();
  useEffect(() => {
    let cancelled = false;
    getDeviceId()
      .then((id) => { if (!cancelled) setDeviceId(id); })
      .catch((error: unknown) =>
        report(failureKey(error, { fallback: "storage" }))
      );
    return () => { cancelled = true; };
  }, [report]);
  return deviceId;
}
