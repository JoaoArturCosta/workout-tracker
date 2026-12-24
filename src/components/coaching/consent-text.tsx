import { useTranslations } from "use-intl";

import { useLocaleChoice } from "@/components/locale-provider";
import { formatPlainDate } from "@/lib/i18n/format";

const SHARED = ["identity", "training", "profile", "logs", "checkins"] as const;

/** What a client agrees to. `CONSENT_VERSION` names these words. */
export function ConsentText({
  coach,
  startDate,
  returning,
}: {
  coach: string;
  startDate: string;
  /** This person was this coach's client before. */
  returning: boolean;
}) {
  const t = useTranslations("consent");
  const { locale } = useLocaleChoice();
  const date = formatPlainDate(locale, startDate);
  return (
    <div className="space-y-3 text-sm leading-relaxed">
      <p>{t("intro", { coach })}</p>
      <ul className="list-disc space-y-1.5 pl-5">
        {SHARED.map((group) => (
          <li key={group}>{t(group, { date })}</li>
        ))}
      </ul>
      <p>{t("writes")}</p>
      <p>{t("ending")}</p>
      {returning && <p className="font-medium">{t("returning", { coach, date })}</p>}
    </div>
  );
}
