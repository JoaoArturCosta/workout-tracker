import { useTranslations } from "use-intl";

import { useLocaleChoice } from "@/components/locale-provider";
import { Button } from "@/components/ui/button";
import { LOCALE_NAMES, LOCALES } from "@/lib/i18n/locale";

/** For pages that open signed out. An account picks in its menu. */
export function LanguageSwitch() {
  const t = useTranslations("account");
  const { locale, pick } = useLocaleChoice();
  return (
    <div role="group" aria-label={t("language")} className="flex justify-center gap-1">
      {LOCALES.map((option) => (
        <Button
          key={option}
          type="button"
          size="sm"
          variant={option === locale ? "secondary" : "ghost"}
          aria-pressed={option === locale}
          onClick={() => pick(option)}
        >
          <span lang={option}>{LOCALE_NAMES[option]}</span>
        </Button>
      ))}
    </div>
  );
}
