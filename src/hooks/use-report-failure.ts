import { useCallback, useEffect, useRef } from "react";
import { useTranslations } from "use-intl";

import { toast } from "@/components/ui/toast";
import type { FailureKey } from "@/lib/i18n/failure-key";

/**
 * Shows a failure as a toast, in the current language. The function never
 * changes, so an effect that uses it does not run again with the language.
 */
export function useReportFailure() {
  const t = useTranslations("failure");
  const current = useRef(t);
  useEffect(() => {
    current.current = t;
  }, [t]);
  return useCallback((key: FailureKey, options?: { id: string }) => {
    toast.error(current.current(key), options);
  }, []);
}
