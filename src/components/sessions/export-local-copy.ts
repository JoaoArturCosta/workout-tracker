import { exportLocalWorkout } from "@/lib/offline-workouts/store";

/** Download what this device stores for a workout, archived copies included. */
export async function exportLocalCopy(sessionId: string) {
  const text = await exportLocalWorkout(sessionId);
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `workout-recovery-${sessionId}.txt`;
  link.click();
  URL.revokeObjectURL(url);
}
