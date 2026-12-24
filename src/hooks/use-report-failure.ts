import { useCallback } from "react";
import { useTranslations } from "use-intl";

import { toast } from "@/components/ui/toast";
import { useLatest } from "@/hooks/use-latest";
import {
  failureKey,
  type FailureKey,
  type FailureOptions,
} from "@/lib/i18n/failure-key";

/**
 * Shows a failure as a toast, in the current language. The function never
 * changes, so an effect that uses it does not run again with the language.
 */
export function useShowFailure() {
  const t = useLatest(useTranslations("failure"));
  return useCallback(
    (key: FailureKey, options?: { id: string }) => {
      toast.error(t.current(key), options);
    },
    [t]
  );
}

/** The same, for an error. */
export function useReportFailure() {
  const show = useShowFailure();
  return useCallback(
    (error: unknown, options?: FailureOptions) =>
      show(failureKey(error, options)),
    [show]
  );
}
