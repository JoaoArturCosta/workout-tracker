import { useTranslations } from "use-intl";

import { useLocaleChoice } from "@/components/locale-provider";
import { formatDecimal } from "@/lib/i18n/format";

/** Writes a set result, as in "62.5 kg · 8 reps · RPE 8". */
export function useSetResult() {
  const t = useTranslations("workout");
  const { locale } = useLocaleChoice();
  return (set: {
    mode: string;
    externalLoadKg?: number | null;
    /** Reps or seconds. */
    value?: number | null;
    rpe?: number | null;
  }) =>
    t(set.mode === "Duration" ? "durationResult" : "repsResult", {
      load: formatDecimal(locale, set.externalLoadKg ?? 0),
      value: String(set.value ?? "—"),
      rpe: String(set.rpe ?? "none"),
    });
}
