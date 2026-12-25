import { BellOff } from "lucide-react";
import { useTranslations } from "use-intl";

export function ForegroundOnlyWarning() {
  const t = useTranslations("alertSetup");
  return (
    <div
      role="status"
      className="flex items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-950"
    >
      <BellOff className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
      <div>
        <p className="font-medium">{t("foregroundOnly")}</p>
        <p className="text-sm">{t("foregroundOnlyBody")}</p>
      </div>
    </div>
  );
}
