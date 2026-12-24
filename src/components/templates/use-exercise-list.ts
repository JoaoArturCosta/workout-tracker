import { useCallback } from "react";

import type { ExerciseList } from "@/components/templates/exercise-selection-dialog";
import { useSession } from "@/lib/session-client";
import { api, type RouterOutputs } from "@/lib/trpc";

/** Every exercise, for an athlete's own template. Only its author can change one. */
export function useExerciseList(): ExerciseList {
  const ownId = useSession().data?.user.id;
  return api.exercise.getAll.useQuery(
    {},
    {
      select: useCallback(
        (rows: RouterOutputs["exercise"]["getAll"]) =>
          rows.map(({ userId, ...exercise }) => ({
            ...exercise,
            own: !!ownId && !!exercise.isCustom && userId === ownId,
          })),
        [ownId]
      ),
    }
  );
}
