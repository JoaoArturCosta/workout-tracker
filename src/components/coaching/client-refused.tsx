import { useEffect } from "react";
import type { TRPCClientErrorLike } from "@trpc/client";
import { useTranslations } from "use-intl";

import { failureKey } from "@/lib/i18n/failure-key";
import { api } from "@/lib/trpc";
import type { AppRouter } from "@/server/api/root";

type ApiError = TRPCClientErrorLike<AppRouter> | null;

/** Says why, in place of what the coach saw. `lostAccess` decides when. */
export function ClientRefused({ error }: { error: ApiError }) {
  const t = useTranslations("failure");
  // An address that holds no id is nobody's client.
  const key = failureKey(error, { overrides: { BAD_REQUEST: "clientNotFound" } });
  return <p>{t(key)}</p>;
}

/** The same in a tab. The page around it asks again, and goes too. */
export function TabRefused({ clientId, error }: { clientId: string; error: ApiError }) {
  const { coach } = api.useUtils();
  useEffect(() => {
    void coach.clients.get.invalidate({ clientId });
  }, [coach, clientId]);
  return <ClientRefused error={error} />;
}
