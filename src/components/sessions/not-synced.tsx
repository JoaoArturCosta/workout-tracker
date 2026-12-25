import { useTranslations } from "use-intl";

import { useWorkoutName } from "@/hooks/use-workout-name";

function NotSynced({ name }: { name: string | null }) {
  const t = useTranslations("startWorkout");
  const workoutName = useWorkoutName();
  return t("notSynced", { name: workoutName(name) });
}

/** For a toast: a workout without a name is called what the language of the moment calls it. */
export const notSynced = (name: string | null) => <NotSynced name={name} />;
