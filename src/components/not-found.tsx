import { useEffect } from "react";
import { useTranslations } from "use-intl";

import { reloadIntoNewVersion } from "@/lib/app-update";

/** An address that this version of the app does not know. A newer one may. */
export function NotFound() {
  const t = useTranslations("notFound");
  useEffect(() => reloadIntoNewVersion(), []);
  return (
    <div className="flex min-h-[400px] items-center justify-center p-6">
      <h1 className="mr-5 border-r pr-6 text-2xl font-medium">404</h1>
      <p className="text-sm">{t("body")}</p>
    </div>
  );
}
