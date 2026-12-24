import { useLayoutEffect, useState } from "react";
import { useTranslations } from "use-intl";

import { AppLoading } from "@/components/app-loading";
import { reloadIntoNewVersion } from "@/lib/app-update";

/** An address that this version of the app does not know. A newer one may. */
export function NotFound() {
  const t = useTranslations("notFound");
  const [looking, setLooking] = useState(true);
  // Before the first paint, because it often gives up at once.
  useLayoutEffect(() => reloadIntoNewVersion(() => setLooking(false)), []);
  if (looking) return <AppLoading />;
  return (
    <div className="flex min-h-[400px] items-center justify-center p-6">
      <h1 className="mr-5 border-r pr-6 text-2xl font-medium">404</h1>
      {/* Shows later than the page opened, so RouteAnnouncer can miss it. */}
      <p role="alert" className="text-sm">{t("body")}</p>
    </div>
  );
}
