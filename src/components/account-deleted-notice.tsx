import { useTranslations } from "use-intl";

import { wasAccountDeleted } from "@/lib/deleted-account";

/** On the signed-out page, why this device is signed out. */
export function AccountDeletedNotice() {
  const t = useTranslations("deleteAccount");
  if (!wasAccountDeleted()) return null;
  return (
    <p role="status" className="rounded-lg border bg-muted px-4 py-3 text-sm">
      {t("done")}
    </p>
  );
}
