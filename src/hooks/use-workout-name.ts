import { useTranslations } from "use-intl";

/** What to call a workout, whose stored name can be missing. */
export function useWorkoutName() {
  const t = useTranslations("workout");
  return (name: string | null | undefined) => name ?? t("unnamed");
}
