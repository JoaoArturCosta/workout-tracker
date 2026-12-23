import type { api } from "@/lib/trpc";

/**
 * Read again whatever is worked out from workouts, after one started, ended or
 * was replaced: the current one, the lists, Progress and the last set values.
 */
export function refreshWorkoutReads(utils: ReturnType<typeof api.useUtils>) {
  void utils.session.getCurrent.invalidate();
  void utils.session.getHistory.invalidate();
  void utils.session.getPriorSetValues.invalidate();
  void utils.progress.invalidate();
}
