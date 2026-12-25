import { useId, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { useTranslations } from "use-intl";

import { useLocaleChoice } from "@/components/locale-provider";
import { isTooLong, isUnsaved, showsTyped, type FeedbackBox } from "@/components/reviews/feedback-boxes";
import {
  REVIEW_FAILURE,
  useFeedbackBox,
  useFeedbackBoxOn,
  useNoteReview,
} from "@/components/reviews/feedback-drafts";
import { NextWeek } from "@/components/reviews/next-week";
import type { ReviewWeek } from "@/components/reviews/types";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useReportFailure } from "@/hooks/use-report-failure";
import { clientCanChange } from "@/lib/checkins/window";
import { FEEDBACK_LIMIT } from "@/lib/coaching/limits";
import { addDays } from "@/lib/coaching/weeks";
import { formatDate, formatPlainDate } from "@/lib/i18n/format";
import { api } from "@/lib/trpc";
import { cn } from "@/lib/utils";

const LINK = "underline underline-offset-4";
const NOTE = "space-y-2 rounded-md border border-amber-500 bg-amber-50 p-3 dark:bg-amber-950";

type SaveState = "draftSaved" | "saving" | "notSaved" | null;

/** Whether what the box shows is stored. */
function saveStateOf(box: FeedbackBox | undefined, review: ReviewWeek["review"]): SaveState {
  // The answer to a save can be lost and the page still read what it stored.
  if (box && isUnsaved(box) && box.text.trim() !== review.text) {
    if (box.other !== null || isTooLong(box.text)) return "notSaved";
    return box.failed ? "notSaved" : "saving";
  }
  return review.text === (review.published ?? "") ? null : "draftSaved";
}

/** What the coach wrote about the week, and what they do next. */
export function Feedback({
  clientId,
  clientName,
  answer,
  isChanged,
  firstChange,
  onMarked,
  textId,
}: {
  clientId: string;
  clientName: string;
  answer: ReviewWeek;
  /** The week is not what it was when the coach opened it. */
  isChanged: boolean;
  /** The id of the first value on the page that changed, if one did. */
  firstChange: string | undefined;
  onMarked: () => void;
  /** Of the text box. */
  textId: string;
}) {
  const t = useTranslations("review");
  const draftForm = useTranslations("draftForm");
  const failure = useTranslations("failure");
  const { locale } = useLocaleChoice();
  const errorId = useId();
  const { current, week, review, lastFeedback, version } = answer;
  const { weekStart } = week;
  const place = { clientId, weekStart, clientName };
  const { box, boxes } = useFeedbackBox(place);
  const [didMark, setDidMark] = useState(false);

  const text = box && showsTyped(box, review.text) ? box.text : review.text;
  const saveState = saveStateOf(box, review);
  const other = box?.other ?? null;
  const tooLong = isTooLong(text);
  const isMarking = box?.isMarking ?? false;
  const isOpen = clientCanChange(weekStart, current);
  const isReviewed = review.state === "reviewed";
  const hasMarked = isReviewed && !review.changedSince && text.trim() === (review.published ?? "");

  const nextWeek = addDays(weekStart, 7);
  // Targets can change for the current week and the one after it, and for no other.
  const targets = nextWeek > current ? nextWeek : current;
  const mark = async () => {
    if (!(await boxes.mark(place, review.text, version))) return;
    setDidMark(true);
    onMarked();
  };
  return (
    <aside
      aria-label={t("feedback")}
      className="space-y-4 text-sm lg:sticky lg:top-6 lg:max-h-[calc(100dvh-3rem)] lg:overflow-y-auto lg:p-1"
    >
      {lastFeedback && (
        <section aria-label={t("lastFeedback")} className="space-y-1">
          <h2 className="font-semibold">{t("lastFeedback")}</h2>
          <p className="break-words whitespace-pre-wrap text-muted-foreground">{lastFeedback}</p>
        </section>
      )}
      <section className="space-y-3">
        <h2 className="font-semibold">{t("feedback")}</h2>
        {isChanged && (
          <div role="alert" className={NOTE}>
            <p className="font-medium">{t("changedWhileOpen")}</p>
            {firstChange ? (
              <p>
                {t("changesMarked")}{" "}
                <button type="button" className={LINK} onClick={() => goTo(firstChange)}>
                  {t("firstChange")}
                </button>
              </p>
            ) : (
              <p>{t("changeNotShown")}</p>
            )}
          </div>
        )}
        {other !== null && (
          <div role="group" aria-label={failure("reviewChanged")} className={NOTE}>
            <p className="font-medium">{failure("reviewChanged")}</p>
            {other ? (
              <blockquote className="border-l-2 pl-3 break-words whitespace-pre-wrap">{other}</blockquote>
            ) : (
              <p>{t("otherEmpty")}</p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => boxes.takeOther(place)}>
                {t("useOther")}
              </Button>
              <Button size="sm" variant="outline" onClick={() => boxes.keepOwn(place)}>
                {t("keepOwn")}
              </Button>
            </div>
          </div>
        )}
        <Textarea
          id={textId}
          aria-label={t("feedback")}
          className="min-h-36"
          value={text}
          aria-invalid={tooLong}
          aria-describedby={tooLong ? errorId : undefined}
          onChange={(event) => boxes.type(place, review.text, event.currentTarget.value)}
          onBlur={() => void boxes.leave(place)}
        />
        {tooLong && (
          <p id={errorId} role="alert" className="text-destructive">
            {draftForm("textRefused", { max: String(FEEDBACK_LIMIT.maxLength) })}
          </p>
        )}
        {saveState && other === null && !tooLong && (
          <div className="flex min-h-8 flex-wrap items-center gap-x-3">
            <SaveNote state={saveState}>{t(saveState)}</SaveNote>
            {saveState === "notSaved" && (
              <Button size="sm" variant="outline" onClick={() => void boxes.save(place)}>
                {t("retry")}
              </Button>
            )}
          </div>
        )}
        {review.reviewedAt && (
          <p>{t("markedOn", { date: formatDate(locale, new Date(review.reviewedAt)) })}</p>
        )}
        {review.changedSince && <p role="status">{t("changedSince")}</p>}
        {!week.ended ? (
          <>
            <Button className="w-full" disabled>{t("mark")}</Button>
            <p className="text-muted-foreground">
              {t("notEnded", { date: formatPlainDate(locale, addDays(weekStart, 6)) })}
            </p>
          </>
        ) : (
          <>
            {!week.checkin && <p>{t("checkinNotSent")}</p>}
            {!hasMarked && (
              <>
                <Button
                  className="w-full"
                  disabled={isMarking || other !== null || tooLong}
                  onClick={() => void mark()}
                >
                  {t("mark")}
                </Button>
                <p className="text-muted-foreground">
                  {t(isOpen ? "markHelp" : "markHelpClosed")}
                </p>
              </>
            )}
            {didMark && hasMarked && <NextWeek clientId={clientId} weekStart={weekStart} />}
            {review.reviewedAt &&
              (!isOpen ? (
                <p>{t("closedToClient")}</p>
              ) : isReviewed ? (
                <Reopen clientId={clientId} weekStart={weekStart} />
              ) : (
                <p>{t("reopened")}</p>
              ))}
          </>
        )}
      </section>
      <p className="flex flex-wrap gap-x-4 gap-y-2">
        <Link
          to="/coach/clients/$clientId"
          params={{ clientId }}
          search={{ tab: "profile", targets }}
          className={LINK}
        >
          {t("targetsFrom", { date: formatPlainDate(locale, targets) })}
        </Link>
        <Link
          to="/coach/clients/$clientId"
          params={{ clientId }}
          search={{ tab: "programme" }}
          className={LINK}
        >
          {t("programme")}
        </Link>
      </p>
    </aside>
  );
}

/** Lets the client change the week again. */
function Reopen({ clientId, weekStart }: { clientId: string; weekStart: string }) {
  const t = useTranslations("review");
  const report = useReportFailure();
  const { client } = api.useUtils();
  const { noteStored, readAgain } = useNoteReview();
  const [isSending, setIsSending] = useState(false);
  const reopen = async () => {
    setIsSending(true);
    try {
      await client.coach.reviews.reopen.mutate({ clientId, weekStart });
      await noteStored({ clientId, weekStart }, (now) => ({ ...now, state: "reopened" }));
    } catch (error) {
      report(error, { id: REVIEW_FAILURE });
      readAgain(clientId);
    }
    setIsSending(false);
  };
  return (
    <div className="space-y-2">
      <Button
        variant="outline"
        className="w-full"
        disabled={isSending}
        onClick={() => void reopen()}
      >
        {t("reopen")}
      </Button>
      <p className="text-muted-foreground">{t("reopenHelp")}</p>
    </div>
  );
}

/** A failure is read out. The rest changes at every pause, so it is not. */
function SaveNote({ state, children }: { state: SaveState; children: ReactNode }) {
  const failed = state === "notSaved";
  return (
    <p
      role={failed ? "alert" : undefined}
      className={cn(failed ? "text-destructive" : "text-muted-foreground")}
    >
      {children}
    </p>
  );
}

const goTo = (id: string) => {
  const element = document.getElementById(id);
  element?.scrollIntoView({ block: "center" });
  element?.focus({ preventScroll: true });
};

/** On a phone the box is below the numbers. This stays in sight until it is reached. */
export function FeedbackBar({
  clientId,
  answer: { week, review },
  textId,
}: {
  clientId: string;
  answer: ReviewWeek;
  textId: string;
}) {
  const t = useTranslations("review");
  const { box } = useFeedbackBox({ clientId, weekStart: week.weekStart });
  const saveState = saveStateOf(box, review);
  return (
    <div className="sticky bottom-0 z-10 -mx-4 flex items-center justify-between gap-3 border-t bg-background px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] text-sm sm:-mx-6 sm:px-6 lg:hidden">
      <p className="text-muted-foreground">{t(saveState ? `short.${saveState}` : `state.${review.state}`)}</p>
      <Button onClick={() => goTo(textId)}>{t("writeFeedback")}</Button>
    </div>
  );
}

/** What was not saved, for a coach who lost the session or the client. */
export function UnsentFeedback({
  clientId,
  date,
}: {
  clientId: string;
  /** From the address, so it can be any day of the week, or no date. */
  date: string;
}) {
  const t = useTranslations("review");
  const { box, boxes } = useFeedbackBoxOn(clientId, date);
  if (!box || !isUnsaved(box)) return null;
  return (
    <div className="max-w-prose space-y-2">
      <p>{t("unsent")}</p>
      <Textarea readOnly aria-label={t("feedback")} value={box.text} />
      <Button size="sm" variant="outline" onClick={() => boxes.discard(box)}>
        {t("discard")}
      </Button>
    </div>
  );
}
