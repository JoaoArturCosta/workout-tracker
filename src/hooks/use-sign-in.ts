import { useCallback } from "react";

import { useShowFailure } from "@/hooks/use-report-failure";
import { signIn } from "@/lib/session-client";

/** Goes to Google, which returns to `to` or else to this page. */
export function useSignIn() {
  const show = useShowFailure();
  return useCallback(
    async (to?: string) => {
      if (!(await signIn(to))) show("signInFailed", { id: "sign-in" });
    },
    [show]
  );
}
