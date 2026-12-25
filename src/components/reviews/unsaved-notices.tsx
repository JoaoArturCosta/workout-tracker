import { Link } from "@tanstack/react-router";
import { useTranslations } from "use-intl";

import { useLocaleChoice } from "@/components/locale-provider";
import { message } from "@/components/message";
import { isUnsaved, type FeedbackBox, type WeekOfClient } from "@/components/reviews/feedback-boxes";
import { toast } from "@/components/ui/toast";
import { failureKey } from "@/lib/i18n/failure-key";
import { formatPlainDate } from "@/lib/i18n/format";

const idOf = ({ clientId, weekStart }: WeekOfClient) => `feedback/${clientId}/${weekStart}`;

function Title({ clientName, weekStart }: { clientName: string; weekStart: string }) {
  const { locale } = useLocaleChoice();
  return useTranslations("review")("feedbackNotSaved", {
    name: clientName,
    date: formatPlainDate(locale, weekStart),
  });
}

function OpenWeek({ clientId, weekStart }: WeekOfClient) {
  return (
    <Link
      to="/coach/clients/$clientId/weeks/$weekStart"
      params={{ clientId, weekStart }}
      className="underline underline-offset-4"
    >
      {useTranslations("review")("openWeek")}
    </Link>
  );
}

/**
 * Tells a coach, on every page, which feedback is not saved. Each week has one notice,
 * which stays until its text is saved. If it is closed, the next failure shows it again.
 */
export function createUnsavedNotices() {
  /** The notices in sight, with the failure that each one names. */
  const shown = new Map<string, string>();
  return {
    show: (error: unknown, box: FeedbackBox) => {
      const id = idOf(box);
      const failure = failureKey(error);
      // It is tried again and again, and a notice is read out each time it changes.
      if (shown.get(id) === failure) return;
      toast.error(<Title {...box} />, {
        id,
        duration: Infinity,
        description: (
          <>
            {message(`failure.${failure}`)} <OpenWeek {...box} />
          </>
        ),
        onDismiss: () => void shown.delete(id),
      });
      shown.set(id, failure);
    },
    /** Takes away the notice of every text that is saved, or that the coach took back. */
    settle: (boxes: Iterable<FeedbackBox>) => {
      for (const box of boxes) {
        if (shown.has(idOf(box)) && !(box.failed && isUnsaved(box))) toast.dismiss(idOf(box));
      }
    },
    clear: () => {
      for (const id of [...shown.keys()]) toast.dismiss(id);
    },
  };
}
