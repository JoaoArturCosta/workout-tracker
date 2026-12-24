import { useId, useState } from "react";
import { useTranslations } from "use-intl";

import { useLocaleChoice } from "@/components/locale-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { CheckinWeekdaySchema, ClientLabelSchema, StartDateSchema } from "@/lib/coaching";
import { plainDateOf, weekdayName } from "@/lib/i18n/format";

const WEEKDAYS = ["1", "2", "3", "4", "5", "6", "7"] as const;

export interface InviteValues {
  label: string;
  startDate: string;
  checkinWeekday: number;
}

interface InviteFormProps {
  /** An invite to edit, or a former client to invite again. */
  initial?: InviteValues;
  /** A former client keeps their name and Check-in day. */
  onlyDate?: boolean;
  submitLabel: "create" | "save";
  pending: boolean;
  onSubmit: (values: InviteValues) => void;
}

export function InviteForm({
  initial,
  onlyDate = false,
  submitLabel,
  pending,
  onSubmit,
}: InviteFormProps) {
  const t = useTranslations("inviteForm");
  const terms = useTranslations("coaching");
  const { locale } = useLocaleChoice();
  const id = useId();
  const [label, setLabel] = useState(initial?.label ?? "");
  const [startDate, setStartDate] = useState(() =>
    initial && StartDateSchema.safeParse(initial.startDate).success
      ? initial.startDate
      : plainDateOf(new Date())
  );
  const [weekday, setWeekday] = useState(initial?.checkinWeekday ?? null);
  const [tried, setTried] = useState(false);

  const values = {
    label: ClientLabelSchema.safeParse(label),
    startDate: StartDateSchema.safeParse(startDate),
    checkinWeekday: CheckinWeekdaySchema.safeParse(weekday),
  };
  const field = (name: keyof typeof values) => ({
    id: `${id}-${name}`,
    "aria-invalid": tried && !values[name].success,
    "aria-describedby": `${id}-${name}-help`,
  });
  /** The help under a field, or what is wrong with it. */
  const help = (name: keyof typeof values, text: string, refused: string) =>
    tried && !values[name].success ? (
      <p id={`${id}-${name}-help`} role="alert" className="text-sm text-destructive">
        {refused}
      </p>
    ) : (
      <p id={`${id}-${name}-help`} className="text-sm text-muted-foreground">
        {text}
      </p>
    );

  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        setTried(true);
        if (values.label.success && values.startDate.success && values.checkinWeekday.success) {
          onSubmit({
            label: values.label.data,
            startDate: values.startDate.data,
            checkinWeekday: values.checkinWeekday.data,
          });
        }
      }}
    >
      {!onlyDate && (
        <div className="space-y-2">
          <Label htmlFor={field("label").id}>{t("label")}</Label>
          <Input
            {...field("label")}
            autoComplete="off"
            value={label}
            onChange={(event) => setLabel(event.target.value)}
          />
          {help("label", t("labelHelp"), t("labelRefused"))}
        </div>
      )}
      <div className="space-y-2">
        <Label htmlFor={field("startDate").id}>{terms("startDate")}</Label>
        <Input
          {...field("startDate")}
          type="date"
          value={startDate}
          onChange={(event) => setStartDate(event.target.value)}
        />
        {help("startDate", t("dateHelp"), t("dateRefused"))}
      </div>
      {!onlyDate && (
        <div className="space-y-2">
          <Label htmlFor={field("checkinWeekday").id}>{terms("checkinDay")}</Label>
          <Select
            id={field("checkinWeekday").id}
            aria-invalid={field("checkinWeekday")["aria-invalid"]}
            className="w-full"
            options={WEEKDAYS.map((value) => ({
              value,
              label: weekdayName(locale, Number(value)),
            }))}
            value={weekday === null ? null : (String(weekday) as (typeof WEEKDAYS)[number])}
            onValueChange={(value) => setWeekday(Number(value))}
            placeholder={t("dayPlaceholder")}
          />
          {help("checkinWeekday", t("dayHelp"), t("dayRefused"))}
        </div>
      )}
      <Button type="submit" className="w-full" disabled={pending}>
        {t(submitLabel)}
      </Button>
    </form>
  );
}
