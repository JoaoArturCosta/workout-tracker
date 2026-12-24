import { Link } from "@tanstack/react-router";
import { useTranslations } from "use-intl";

import { DayForm } from "@/components/checkins/day-form";
import { DayStrip } from "@/components/checkins/day-strip";
import { useCheckinDrafts } from "@/components/checkins/drafts";
import { useLocaleChoice } from "@/components/locale-provider";
import { message } from "@/components/message";
import { ReadStatus } from "@/components/read-status";
import { SignInRequired } from "@/components/sign-in-required";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { toast } from "@/components/ui/toast";
import { useDeviceDate } from "@/hooks/use-device-date";
import { useReportFailure } from "@/hooks/use-report-failure";
import type { DayField } from "@/lib/checkins/summary";
import { DAY_LIMITS } from "@/lib/coaching/limits";
import { weekdayOf, weekStartOf } from "@/lib/coaching/weeks";
import { formatDayName, formatPlainDate, formatPlainRange } from "@/lib/i18n/format";
import { useSession } from "@/lib/session-client";
import { api, type RouterOutputs } from "@/lib/trpc";

type OwnWeek = RouterOutputs["checkin"]["week"];

const DAY_FIELDS = Object.keys(DAY_LIMITS) as DayField[];

/** The coach can change the targets. Health data does not stay after the page is left. */
const FRESH = { staleTime: 0, gcTime: 0 } as const;

/** A row whose values were all cleared is not one. */
const isLogged = (row: OwnWeek["days"][number]) =>
  DAY_FIELDS.some((field) => row[field] !== null);

/** What a client logs for their coach. */
export default function CheckInPage() {
  const t = useTranslations("checkin");
  const session = useSession();
  const [device, readDeviceDate] = useDeviceDate();
  const { holdsUnsaved } = useCheckinDrafts();
  const query = api.checkin.week.useQuery(
    { date: device, today: device },
    {
      enabled: session.status === "authenticated",
      ...FRESH,
      // On a new day the last answer stays until the next one, but only for what is
      // being typed: it would offer yesterday to someone who starts today.
      placeholderData: (previous) => (holdsUnsaved ? previous : undefined),
    }
  );
  const hasNoCoach = query.error?.data?.domainErrorCode === "RELATIONSHIP_NOT_FOUND";

  if (session.status === "unauthenticated") {
    return <SignInRequired>{t("signIn")}</SignInRequired>;
  }
  return (
    <div className="container mx-auto max-w-2xl space-y-6 p-4 sm:p-6">
      <h1 className="text-3xl font-bold">{t("title")}</h1>
      {hasNoCoach ? (
        <>
          <p>{t("noCoach")}</p>
          <Link to="/" className={buttonVariants({ variant: "outline" })}>
            {t("home")}
          </Link>
        </>
      ) : query.data ? (
        <CheckIn first={query.data} readDeviceDate={readDeviceDate} />
      ) : (
        <ReadStatus what="checkin" query={query} />
      )}
    </div>
  );
}

/** `first` is the answer for the date of the device. The server corrects that date. */
function CheckIn({ first, readDeviceDate }: { first: OwnWeek; readDeviceDate: () => void }) {
  const report = useReportFailure();
  const drafts = useCheckinDrafts();
  const { checkin } = api.useUtils();
  const { today, openDays } = first;
  const day = drafts.shownOn(today);

  const startOf = (date: string) => weekStartOf(date, weekdayOf(openDays.from));
  const others = [...new Set([openDays.from, startOf(today), startOf(day)])].filter(
    (weekStart) => weekStart !== first.weekStart
  );
  const queries = api.useQueries((t) =>
    others.map((date) => t.checkin.week({ date, today }, FRESH))
  );
  const missing = queries.find(({ data }) => data === undefined);
  const weeks = [first, ...queries.flatMap(({ data }) => data ?? [])];
  const week = weeks.find(({ weekStart }) => weekStart === startOf(day));

  const saveDay = api.checkin.saveDay.useMutation({
    // Offline it fails at once instead of waiting for a connection: a save that
    // waits could arrive when the day means something else.
    networkMode: "always",
    // What was sent is health data too.
    gcTime: 0,
    onSuccess: () => toast.success(message("draftForm.saved"), { id: "saved" }),
    onError: (error) => {
      report(error);
      // The day can have closed because a new week started here.
      if (error.data?.domainErrorCode === "CHECKIN_DAY_NOT_OPEN") readDeviceDate();
      // The coaching may have ended.
      void checkin.week.invalidate();
    },
  });
  const readAgain = () =>
    checkin.week.refetch(undefined, { type: "active" }, { throwOnError: true }).then(
      () => true,
      () => false
    );

  return (
    <Card>
      <CardContent className="space-y-4">
        <DayStrip
          open={openDays}
          chosen={day}
          logged={new Set(weeks.flatMap(({ days }) => days.filter(isLogged).map((row) => row.localDate)))}
          unsaved={Object.keys(drafts.days)}
          onChoose={(date) => drafts.choose(date, today)}
        />
        {missing && <ReadStatus what="checkin" query={missing} />}
        {week && (
          <>
            <Notes day={day} openDays={openDays} sharedFrom={week.sharedFrom} />
            <DayForm
              key={day}
              date={day}
              saved={week.days.find(({ localDate }) => localDate === day) ?? null}
              targets={week.targets}
              cardio={week.summary.cardioMinutes}
              typed={drafts.days[day] ?? {}}
              setTyped={(change) => drafts.typeDay(day, today, change)}
              save={async (values) => {
                await saveDay.mutateAsync({ date: day, values });
                drafts.stayOn(day, today);
                return readAgain();
              }}
            />
          </>
        )}
      </CardContent>
    </Card>
  );
}

/** What to know about the chosen day before logging it. */
function Notes({
  day,
  openDays: { from, to },
  sharedFrom,
}: Pick<OwnWeek, "openDays" | "sharedFrom"> & { day: string }) {
  const t = useTranslations("checkin");
  const { locale } = useLocaleChoice();
  const isOpen = from <= day && day <= to;
  return (
    <div className="space-y-2">
      <h2 className="text-lg font-semibold">{formatDayName(locale, day)}</h2>
      {!isOpen && (
        <p role="status" className="text-sm">
          {t("closed", { range: formatPlainRange(locale, from, to) })}
        </p>
      )}
      {day < sharedFrom && (
        <p className="text-sm text-muted-foreground">
          {t("notShared", { date: formatPlainDate(locale, sharedFrom) })}
        </p>
      )}
    </div>
  );
}
