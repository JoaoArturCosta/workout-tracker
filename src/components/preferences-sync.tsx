import { useEffect, useRef } from "react";

import { isLocaleChange, useLocaleChoice } from "@/components/locale-provider";
import { useSession } from "@/lib/session-client";
import { api } from "@/lib/trpc";

/** Brings the account's language here and tells the account this time zone. */
export function PreferencesSync() {
  const signedIn = useSession().status === "authenticated";
  const { adopt } = useLocaleChoice();
  const utils = api.useUtils();
  const { data } = api.preferences.get.useQuery(undefined, {
    enabled: signedIn,
  });
  /** Null after a failure: the account may hold either zone, so send again. */
  const sentTimeZone = useRef<string | null>(undefined);
  // Nobody asked for this, so a failure is not worth a message.
  const { mutate: sendTimeZone } = api.preferences.setTimeZone.useMutation({
    onError: () => {
      sentTimeZone.current = null;
    },
  });

  useEffect(() => {
    if (data) adopt(data.locale);
  }, [data, adopt]);

  useEffect(() => {
    if (!signedIn) return;
    // A read from before the pick in the other tab must not undo it.
    const onStorage = async (event: StorageEvent) => {
      if (!isLocaleChange(event)) return;
      await utils.preferences.get.cancel();
      await utils.preferences.get.invalidate();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [signedIn, utils]);

  useEffect(() => {
    if (!data || !signedIn) return;
    const check = () => {
      if (document.visibilityState !== "visible") return;
      const { timeZone } = Intl.DateTimeFormat().resolvedOptions();
      const known =
        sentTimeZone.current === undefined ? data.timeZone : sentTimeZone.current;
      if (timeZone === known) return;
      sentTimeZone.current = timeZone;
      sendTimeZone({ timeZone });
    };
    check();
    // A phone can cross into another zone while the app stays open.
    document.addEventListener("visibilitychange", check);
    return () => document.removeEventListener("visibilitychange", check);
  }, [data, signedIn, sendTimeZone]);

  return null;
}
