import { useTranslations } from "use-intl";

import { useLocaleChoice } from "@/components/locale-provider";
import type {
  DAY_LIMITS,
  INTAKE_LIMITS,
  Limit,
  NOTES_LIMITS,
  TARGET_LIMITS,
  WEEKLY_LIMITS,
} from "@/lib/coaching/limits";
import { formatDecimal, formatPlainDate } from "@/lib/i18n/format";
import type en from "@/messages/en.json";

export type FieldName =
  | keyof typeof INTAKE_LIMITS
  | keyof typeof NOTES_LIMITS
  | keyof typeof TARGET_LIMITS
  | keyof typeof DAY_LIMITS
  | keyof typeof WEEKLY_LIMITS;
export type FieldValue = string | number | null;

const UNITS: { readonly [name in FieldName]?: keyof typeof en.unit } = {
  heightCm: "cm",
  targetWeightKg: "kg",
  caloriesKcal: "kcal",
  proteinG: "g",
  carbsG: "g",
  fatG: "g",
  sleepHours: "hours",
  cardioMinutesWeek: "minutes",
  waterL: "liters",
  weightKg: "kg",
  cardioMinutes: "minutes",
};

export const isNumber = (limit: Limit) => "decimals" in limit;
export const isDate = (limit: Limit) => "min" in limit && !("decimals" in limit);

/** The words for a field of a client profile, the coach's notes, the targets or a check-in. */
export function useFieldText() {
  const t = useTranslations("profileField");
  const unit = useTranslations("unit");
  const { locale } = useLocaleChoice();
  /** Puts the unit of a field after an amount that is written already. */
  const withUnit = (name: FieldName, amount: string) => {
    const key = UNITS[name];
    return key ? t("amount", { value: amount, unit: unit(key) }) : amount;
  };
  return {
    withUnit,
    name: (name: FieldName) => t(name),
    /** The name, with the unit of what goes in the field. */
    label: (name: FieldName) => {
      const key = UNITS[name];
      return key ? t("withUnit", { label: t(name), unit: unit(key) }) : t(name);
    },
    /** A value to read. Null shows as nothing, so say what that means. */
    value: (name: FieldName, limit: Limit, value: FieldValue) => {
      if (value === null) return null;
      if (isDate(limit)) return formatPlainDate(locale, String(value));
      if (!isNumber(limit)) return String(value);
      return withUnit(name, formatDecimal(locale, value));
    },
  };
}
