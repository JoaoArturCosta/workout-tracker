import { message } from "@/components/message";
import { toast } from "@/components/ui/toast";
import {
  failureKey,
  type FailureKey,
  type FailureOptions,
} from "@/lib/i18n/failure-key";

interface ToastOptions {
  /** Failures with the same ID share one toast. */
  id?: string;
}

function showFailure(key: FailureKey, options?: ToastOptions) {
  toast.error(message(`failure.${key}`), options);
}

function reportFailure(
  error: unknown,
  { id, ...options }: FailureOptions & ToastOptions = {}
) {
  showFailure(failureKey(error, options), { id });
}

/**
 * Shows a failure as a toast. The function never changes, so an effect that
 * uses it does not run again with the language.
 */
export const useShowFailure = () => showFailure;

/** The same, for an error. */
export const useReportFailure = () => reportFailure;
