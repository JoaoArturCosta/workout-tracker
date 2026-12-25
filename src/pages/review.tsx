import { useId, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useTranslations } from "use-intl";

import { isLogged } from "@/components/checkins/is-logged";
import { ClientRefused } from "@/components/coaching/client-refused";
import { lostAccess } from "@/components/coaching/lost-access";
import { useLocaleChoice } from "@/components/locale-provider";
import { ReadStatus } from "@/components/read-status";
import { Answers } from "@/components/reviews/answers";
import { DaysTable } from "@/components/reviews/days-table";
import { ChangesContext } from "@/components/reviews/changed";
import { changesOf } from "@/components/reviews/changes";
import { Feedback, FeedbackBar, UnsentFeedback } from "@/components/reviews/feedback";
import { NumbersTable } from "@/components/reviews/numbers-table";
import { Section } from "@/components/reviews/section";
import { TrainingTable } from "@/components/reviews/training-table";
import { TrendTable } from "@/components/reviews/trend-table";
import type { ReviewWeek } from "@/components/reviews/types";
import { SignInRequired } from "@/components/sign-in-required";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { addDays } from "@/lib/coaching/weeks";
import {
  formatDate,
  formatHourAndMinute,
  formatPlainDate,
  formatPlainRange,
} from "@/lib/i18n/format";
import { useSession } from "@/lib/session-client";
import { api } from "@/lib/trpc";

/** The client logs all the time. Health data does not stay after the page is left. */
const FRESH = { staleTime: 0, gcTime: 0, refetchOnWindowFocus: true } as const;

interface ReviewPageProps {
  clientId: string;
  /** From the address, so it can be any text. The answer names the week. */
  weekStart: string;
}

/** One Coaching week of a client, for the coach who reviews it. */
export default function ReviewPage(props: ReviewPageProps) {
  // Another client or another week is another page, so nothing of one is in the other.
  return <WeekOfClient key={`${props.clientId}/${props.weekStart}`} {...props} />;
}

function WeekOfClient({ clientId, weekStart }: ReviewPageProps) {
  const t = useTranslations("review");
  const failure = useTranslations("failure");
  const session = useSession();
  const enabled = session.status === "authenticated";
  const client = api.coach.clients.get.useQuery({ clientId }, { enabled, staleTime: 0 });
  const week = api.coach.reviews.week.useQuery(
    { clientId, date: weekStart },
    { enabled, ...FRESH }
  );

  if (session.status === "unauthenticated") {
    return (
      <>
        <SignInRequired>{t("signIn")}</SignInRequired>
        <div className="mx-auto max-w-md px-6 pb-6">
          <UnsentFeedback clientId={clientId} weekStart={weekStart} />
        </div>
      </>
    );
  }

  // The address can hold a week that is none, of someone who is their client.
  const { code, domainErrorCode } = week.error?.data ?? {};
  const isNoWeek = code === "BAD_REQUEST" || domainErrorCode === "WEEK_NOT_THEIRS";
  const refused = ({ error }: Pick<typeof client, "error"> | Pick<typeof week, "error">) => (
    <>
      <ClientRefused error={error} />
      <UnsentFeedback clientId={clientId} weekStart={weekStart} />
    </>
  );
  let page: ReactNode;
  if (lostAccess(client)) {
    page = refused(client);
  } else if (lostAccess(week) && !isNoWeek) {
    page = refused(week);
  } else if (client.data === null) {
    page = <p>{failure("clientNotFound")}</p>;
  } else if (!client.data) {
    page = <ReadStatus what="client" query={client} />;
  } else {
    const { startDate } = client.data;
    const name = client.data.name ?? t("unnamed");
    page = (
      <>
        <Link
          to="/coach/clients/$clientId"
          params={{ clientId }}
          className="text-sm text-muted-foreground underline underline-offset-4"
        >
          {name}
        </Link>
        {isNoWeek ? (
          <p>{failure("weekNotTheirs")}</p>
        ) : week.data ? (
          <Review clientId={clientId} clientName={name} answer={week.data} startDate={startDate} />
        ) : (
          <ReadStatus what="review" query={week} />
        )}
      </>
    );
  }
  return <div className="container mx-auto max-w-7xl space-y-2 p-4 sm:p-6">{page}</div>;
}

function Review({
  clientId,
  clientName,
  answer,
  startDate,
}: {
  clientId: string;
  clientName: string;
  answer: ReviewWeek;
  startDate: string;
}) {
  const t = useTranslations("review");
  const text = useTranslations("week");
  const { locale } = useLocaleChoice();
  const { week, trend, training, review, first, current } = answer;
  const { weekStart } = week;
  const textId = useId();
  // What the coach looked at. The page reads the week again, and marking needs its
  // newest numbers, so it says which are new.
  const [seen, setSeen] = useState(answer);
  const isChanged = seen.version !== answer.version;
  const changes = changesOf(seen, answer);
  // The first week that the coach sees has none before it.
  const before = trend.at(-2);
  const hasDays = week.days.some(isLogged);
  const isEmpty = !hasDays && !week.checkin && week.summary.workouts === 0;
  const changedAt = week.changedAt && new Date(week.changedAt);
  return (
    <ChangesContext value={changes}>
      <div className="space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-bold">
              {text("title", { range: formatPlainRange(locale, weekStart, addDays(weekStart, 6)) })}
            </h1>
            <Badge variant="outline">{t(`state.${review.state}`)}</Badge>
          </div>
          <nav aria-label={t("weeks")} className="flex gap-2">
            <WeekLink clientId={clientId} to={weekStart > first ? addDays(weekStart, -7) : null}>
              <ChevronLeft />
              {text("before")}
            </WeekLink>
            <WeekLink clientId={clientId} to={weekStart < current ? addDays(weekStart, 7) : null}>
              {text("after")}
              <ChevronRight />
            </WeekLink>
          </nav>
        </header>
        <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="min-w-0 space-y-8">
            <div className="space-y-1 text-sm empty:hidden">
              {isEmpty && <p role="status">{t("empty")}</p>}
              {startDate > weekStart && (
                <p>{t("startedOn", { date: formatPlainDate(locale, startDate) })}</p>
              )}
              {changedAt && (
                <p className="text-muted-foreground">
                  {text("changed", {
                    date: formatDate(locale, changedAt),
                    time: formatHourAndMinute(locale, changedAt),
                  })}
                </p>
              )}
            </div>
            <Section title={t("thisWeek")}>
              <NumbersTable week={week} before={before} />
            </Section>
            <Section title={t("answers")} about={t("answersHelp")}>
              <Answers checkin={week.checkin} before={before?.checkin ?? null} />
            </Section>
            <Section title={text("dayList")}>
              {hasDays ? (
                <DaysTable week={week} startDate={startDate} />
              ) : (
                <p className="text-sm">{text("noDayLogged")}</p>
              )}
            </Section>
            <Section title={t("training")} about={t("trainingHelp")}>
              <TrainingTable weekStart={weekStart} workouts={training.workouts} />
            </Section>
            <Section title={t("trend")}>
              <TrendTable
                label={t("trend")}
                clientId={clientId}
                weeks={trend}
                weekStart={weekStart}
              />
            </Section>
            <FeedbackBar clientId={clientId} answer={answer} textId={textId} />
          </div>
          <Feedback
            clientId={clientId}
            clientName={clientName}
            answer={answer}
            isChanged={isChanged}
            firstChange={changes[0]}
            onMarked={() => setSeen(answer)}
            textId={textId}
          />
        </div>
      </div>
    </ChangesContext>
  );
}

/** Looks like a button. `to` is the first day of the week, or null if there is none. */
function WeekLink({
  clientId,
  to,
  children,
}: {
  clientId: string;
  to: string | null;
  children: ReactNode;
}) {
  if (to === null) {
    return <Button variant="outline" size="sm" disabled>{children}</Button>;
  }
  return (
    <Link
      to="/coach/clients/$clientId/weeks/$weekStart"
      params={{ clientId, weekStart: to }}
      className={buttonVariants({ variant: "outline", size: "sm" })}
    >
      {children}
    </Link>
  );
}
