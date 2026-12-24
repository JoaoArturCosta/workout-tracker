import { useTranslations } from "use-intl";

import { useLocaleChoice } from "@/components/locale-provider";
import { formatPlainDate, weekdayName } from "@/lib/i18n/format";

/** The two dates that a coach and a client agree on. */
export function Terms({
  startDate,
  checkinWeekday,
}: {
  startDate: string;
  checkinWeekday: number;
}) {
  const t = useTranslations("coaching");
  const { locale } = useLocaleChoice();
  return (
    <dl className="flex flex-wrap gap-x-8 gap-y-2 text-sm">
      <div>
        <dt className="text-muted-foreground">{t("startDate")}</dt>
        <dd className="font-medium">{formatPlainDate(locale, startDate)}</dd>
      </div>
      <div>
        <dt className="text-muted-foreground">{t("checkinDay")}</dt>
        <dd className="font-medium">{weekdayName(locale, checkinWeekday)}</dd>
      </div>
    </dl>
  );
}
