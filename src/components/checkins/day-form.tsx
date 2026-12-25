import { useTranslations } from "use-intl";

import type { DayDraft } from "@/components/checkins/drafts";
import { DAY_FIELDS } from "@/components/checkins/is-logged";
import { DraftFields } from "@/components/coaching/draft-fields";
import { useFieldText } from "@/components/coaching/profile-fields";
import { useDraftForm } from "@/components/coaching/use-draft-form";
import { useLocaleChoice } from "@/components/locale-provider";
import { DaySchema } from "@/lib/checkins/input";
import type { DayField, DayValues, WeekSummary } from "@/lib/checkins/summary";
import { DAY_LIMITS, TARGET_LIMITS } from "@/lib/coaching/limits";
import type { TargetValues } from "@/lib/coaching/profile";
import { formatDayName } from "@/lib/i18n/format";

/** The Daily target of a field. There is none for the weight, and cardio has one for the week. */
const isTarget = (name: DayField): name is DayField & keyof TargetValues =>
  Object.hasOwn(TARGET_LIMITS, name);

/** What a client logs for one day. */
export function DayForm({
  date,
  saved,
  targets,
  cardio,
  typed,
  setTyped,
  stillSaving,
  disabled,
  isReviewed,
  save,
}: {
  date: string;
  saved: DayValues | null;
  targets: TargetValues | null;
  cardio: WeekSummary["cardioMinutes"];
  typed: DayDraft;
  setTyped: (change: (now: DayDraft) => DayDraft) => void;
  stillSaving: boolean;
  disabled: boolean;
  /** Then only what was typed and not saved can still change, to copy it or put it back. */
  isReviewed: boolean;
  save: (values: Partial<DayValues>) => Promise<boolean>;
}) {
  const t = useTranslations("checkin");
  const text = useFieldText();
  const { locale } = useLocaleChoice();
  const form = useDraftForm<DayValues>({
    limits: DAY_LIMITS,
    schema: DaySchema.innerType(),
    saved,
    typed,
    setTyped,
    stillSaving,
    save,
  });
  const targetFor = (name: keyof TargetValues) =>
    text.value(name, TARGET_LIMITS[name], targets?.[name] ?? null);
  const hint = (name: DayField) => {
    if (name === "cardioMinutes") {
      const target = targetFor("cardioMinutesWeek");
      const total = text.value(name, DAY_LIMITS[name], cardio.total ?? 0) ?? "";
      if (target) return t("cardioTarget", { total, target });
      return cardio.days > 0 ? t("cardioWeek", { total }) : null;
    }
    const target = isTarget(name) ? targetFor(name) : null;
    return target && t("target", { value: target });
  };
  return (
    <DraftFields
      form={form}
      names={DAY_FIELDS}
      labels={{ steps: t("steps") }}
      hint={hint}
      disabled={disabled || isReviewed}
      readOnly={isReviewed && Object.keys(typed).length === 0}
      compact
      save={t("saveDay", { day: formatDayName(locale, date) })}
    />
  );
}
