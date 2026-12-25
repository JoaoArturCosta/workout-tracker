import { useTranslations } from "use-intl";

import { useFieldText } from "@/components/coaching/profile-fields";
import { useLocaleChoice } from "@/components/locale-provider";
import { Badge } from "@/components/ui/badge";
import type { ComparedField } from "@/lib/checkins/summary";
import { DAY_LIMITS, TARGET_LIMITS } from "@/lib/coaching/limits";
import type { TargetValues } from "@/lib/coaching/profile";
import { formatDifference, formatPlainDate, formatWeightAverage } from "@/lib/i18n/format";
import type { RouterOutputs } from "@/lib/trpc";

type OwnWeek = RouterOutputs["checkin"]["week"];

interface Row {
  name: string;
  /** Null when there is nothing to count. */
  value: string | null;
  about: (string | null)[];
  met?: boolean | null;
}

const COMPARED = [
  "caloriesKcal",
  "proteinG",
  "carbsG",
  "fatG",
  "sleepHours",
] as const satisfies readonly ComparedField[];

/** The averages and totals of one Coaching week beside its targets. */
export function WeekNumbers({
  week: { weekStart, summary, targets, ended },
  sharedFrom = weekStart,
}: {
  week: Pick<OwnWeek, "weekStart" | "summary" | "targets" | "ended">;
  /** The first day that counts. */
  sharedFrom?: string;
}) {
  const t = useTranslations("week");
  const text = useFieldText();
  const { locale } = useLocaleChoice();
  const { averages, fromTarget, weightChangeKg, cardioMinutes, workouts, met } = summary;

  const days = (count: number) => (count > 0 ? t("days", { count }) : t("noDays"));
  const day = (name: keyof typeof DAY_LIMITS, value: number | null) =>
    text.value(name, DAY_LIMITS[name], value);
  const target = (name: keyof TargetValues) => {
    const value = targets?.[name] ?? null;
    return value === null
      ? null
      : t("target", { target: text.value(name, TARGET_LIMITS[name], value) ?? "" });
  };
  /** Says how far the average is from the target, and leaves the verdict to people. */
  const targetWithDifference = (name: ComparedField) => {
    const difference = fromTarget[name];
    if (difference === null) return target(name);
    return t("targetDifference", {
      target: text.value(name, TARGET_LIMITS[name], targets?.[name] ?? null) ?? "",
      difference: formatDifference(locale, difference, DAY_LIMITS[name].decimals),
    });
  };

  const weight = averages.weightKg.average;
  const rows: Row[] = [
    {
      name: text.name("weightKg"),
      value:
        weight === null ? null : text.withUnit("weightKg", formatWeightAverage(locale, weight)),
      about: [days(averages.weightKg.days)],
    },
    {
      name: t("weightChange"),
      value:
        weightChangeKg === null
          ? null
          : text.withUnit(
              "weightKg",
              formatDifference(locale, weightChangeKg, DAY_LIMITS.weightKg.decimals)
            ),
      about: [weightChangeKg === null ? t("noWeightChange") : t("weightChangeHelp")],
    },
    ...COMPARED.map((name) => ({
      name: text.name(name),
      value: day(name, averages[name].average),
      about: [days(averages[name].days), targetWithDifference(name)],
    })),
    {
      name: text.name("steps"),
      value: day("steps", averages.steps.average),
      about: [days(averages.steps.days), target("steps")],
      met: met.steps,
    },
    {
      name: text.name("cardioMinutesWeek"),
      value: day("cardioMinutes", cardioMinutes.total),
      about: [days(cardioMinutes.days), target("cardioMinutesWeek")],
      met: met.cardio,
    },
    {
      name: text.name("workoutsWeek"),
      value: String(workouts),
      about: [target("workoutsWeek")],
      met: met.workouts,
    },
  ];
  const water = target("waterL");
  if (water) rows.push({ name: text.name("waterL"), value: null, about: [water, t("notLogged")] });

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">{t("help")}</p>
      {sharedFrom > weekStart && (
        <p className="text-sm">{t("countsFrom", { date: formatPlainDate(locale, sharedFrom) })}</p>
      )}
      <dl className="divide-y text-sm">
        {rows.map(({ name, value, about, met: reached }) => {
          const details = about.filter((part) => part !== null).join(". ");
          return (
            <div key={name} className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-0.5 py-2">
              <dt>{name}</dt>
              <dd className="text-right font-medium tabular-nums">{value ?? "—"}</dd>
              {details && (
                <dd className="col-start-1 text-xs text-muted-foreground tabular-nums">{details}</dd>
              )}
              {/* A total can still reach its target until the week has ended. */}
              {(reached || (reached === false && ended)) && (
                <dd className="col-start-2 text-right">
                  <Badge variant={reached ? "secondary" : "outline"}>
                    {reached ? t("met") : t("notMet")}
                  </Badge>
                </dd>
              )}
            </div>
          );
        })}
      </dl>
    </div>
  );
}
