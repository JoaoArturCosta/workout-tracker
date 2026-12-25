import { useTranslations } from "use-intl";

import type { WeekDraft } from "@/components/checkins/drafts";
import { DraftFields } from "@/components/coaching/draft-fields";
import { useDraftForm } from "@/components/coaching/use-draft-form";
import { useLocaleChoice } from "@/components/locale-provider";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { SaveWeekSchema, type WeekToSave } from "@/lib/checkins/input";
import { WEEKLY_LIMITS } from "@/lib/coaching/limits";
import { addDays } from "@/lib/coaching/weeks";
import { formatPlainRange } from "@/lib/i18n/format";
import type { RouterOutputs } from "@/lib/trpc";

type Weekly = NonNullable<RouterOutputs["checkin"]["week"]["checkin"]>;

const WEEK_NAMES = Object.keys(WEEKLY_LIMITS) as (keyof Weekly)[];

/** What a client answers about one Coaching week. */
export function WeekForm({
  weekStart,
  isOver,
  saved,
  typed,
  setTyped,
  stillSaving,
  disabled,
  save,
}: {
  weekStart: string;
  /** A later week has ended too. It holds something that was not sent. */
  isOver: boolean;
  saved: Weekly | null;
  typed: WeekDraft;
  setTyped: (change: (now: WeekDraft) => WeekDraft) => void;
  stillSaving: boolean;
  disabled: boolean;
  save: (week: WeekToSave) => Promise<boolean>;
}) {
  const t = useTranslations("checkin");
  const { locale } = useLocaleChoice();
  const form = useDraftForm<Weekly>({
    limits: WEEKLY_LIMITS,
    schema: SaveWeekSchema.innerType(),
    saved,
    typed,
    setTyped,
    stillSaving,
    save: (changes) => save(SaveWeekSchema.parse({ weekStart, ...changes })),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle role="heading" aria-level={2} className="leading-snug">
          {t("weekly", { range: formatPlainRange(locale, weekStart, addDays(weekStart, 6)) })}
        </CardTitle>
        <p className="text-sm text-muted-foreground">
          {isOver ? t("weeklyOver") : saved ? t("weeklySent") : t("weeklyHelp")}
        </p>
      </CardHeader>
      <CardContent>
        <DraftFields
          form={form}
          names={WEEK_NAMES}
          labels={{ summary: t("weeklyNote") }}
          disabled={disabled}
          compact
          save={saved ? t("saveWeekly") : t("sendWeekly")}
        />
      </CardContent>
    </Card>
  );
}
