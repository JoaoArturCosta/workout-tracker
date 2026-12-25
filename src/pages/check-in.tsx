import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { TRPCClientError } from "@trpc/client";
import { getQueryKey } from "@trpc/react-query";
import { useTranslations } from "use-intl";

import { DayForm } from "@/components/checkins/day-form";
import { DayStrip } from "@/components/checkins/day-strip";
import { useCheckinDrafts } from "@/components/checkins/drafts";
import { DAY_FIELDS, isLogged } from "@/components/checkins/is-logged";
import { WeekForm } from "@/components/checkins/week-form";
import { WeekNumbers } from "@/components/checkins/week-numbers";
import { useLocaleChoice } from "@/components/locale-provider";
import { message } from "@/components/message";
import { ReadStatus } from "@/components/read-status";
import { SignInRequired } from "@/components/sign-in-required";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { toast } from "@/components/ui/toast";
import { useDeviceDate } from "@/hooks/use-device-date";
import { useReportFailure } from "@/hooks/use-report-failure";
import type { DayValues } from "@/lib/checkins/summary";
import { addDays, weekdayOf, weekStartOf } from "@/lib/coaching/weeks";
import { FRESH } from "@/lib/fresh";
import { formatDayName, formatPlainDate, formatPlainRange } from "@/lib/i18n/format";
import { useSession } from "@/lib/session-client";
import { api, type RouterOutputs } from "@/lib/trpc";

type OwnWeek = RouterOutputs["checkin"]["week"];

const NOTHING_LOGGED = Object.fromEntries(DAY_FIELDS.map((field) => [field, null])) as DayValues;

const saysNoCoach = (error: unknown) =>
  error instanceof TRPCClientError && error.data?.domainErrorCode === "RELATIONSHIP_NOT_FOUND";

/** What a client logs for their coach. */
export default function CheckInPage() {
  const t = useTranslations("checkin");
  const session = useSession();
  const [device, readDeviceDate] = useDeviceDate();
  const { holdsDraft, holdsUnsaved } = useCheckinDrafts();
  const query = api.checkin.week.useQuery(
    { date: device, today: device },
    { enabled: session.status === "authenticated", ...FRESH }
  );
  const [last, setLast] = useState(query.data);
  if (query.data && query.data !== last) setLast(query.data);
  // On a new day the last answer stays until there is another, also when the read
  // fails, but only for what is being typed: it would offer yesterday to someone who
  // starts today.
  const hasNoCoach = saysNoCoach(query.error);
  const first = query.data ?? (holdsUnsaved || hasNoCoach ? last : undefined);
  // Someone whose coaching ends while they type can still read and copy it.
  const staysToCopy = hasNoCoach && holdsDraft && first !== undefined;

  if (session.status === "unauthenticated") {
    return <SignInRequired>{t("signIn")}</SignInRequired>;
  }
  return (
    <div className="container mx-auto max-w-2xl space-y-6 p-4 sm:p-6">
      <h1 className="text-3xl font-bold">{t("title")}</h1>
      {hasNoCoach && !staysToCopy ? (
        <>
          <p>{t("noCoach")}</p>
          <Link to="/" className={buttonVariants({ variant: "outline" })}>
            {t("home")}
          </Link>
        </>
      ) : (
        <>
          {staysToCopy ? (
            <p role="status">{t("ended")}</p>
          ) : (
            (!first || query.isError) && <ReadStatus what="checkin" query={query} />
          )}
          {first && (
            <CheckIn first={first} readDeviceDate={readDeviceDate} canSave={!hasNoCoach} />
          )}
        </>
      )}
    </div>
  );
}

/** `first` is the answer for the date of the device. The server corrects that date. */
function CheckIn({
  first,
  readDeviceDate,
  canSave,
}: {
  first: OwnWeek;
  readDeviceDate: () => void;
  canSave: boolean;
}) {
  const report = useReportFailure();
  const drafts = useCheckinDrafts();
  const { checkin } = api.useUtils();
  const queryClient = useQueryClient();
  const { today, openDays, relationshipId, report: due } = first;
  const day = drafts.shownOn(today);

  const startOf = (date: string) => weekStartOf(date, weekdayOf(openDays.from));
  const weekDrafts = drafts.weeks[relationshipId] ?? {};
  const unsentWeeks = Object.keys(weekDrafts);
  const others = [
    ...new Set([openDays.from, startOf(today), startOf(day), ...unsentWeeks]),
  ].filter((weekStart) => weekStart !== first.weekStart);
  const queries = api.useQueries((t) =>
    others.map((date) => t.checkin.week({ date, today }, FRESH))
  );
  const missing = queries.find(({ data }) => data === undefined);
  const weeks = [first, ...queries.flatMap(({ data }) => data ?? [])];
  const week = weeks.find(({ weekStart }) => weekStart === startOf(day));
  // After a change of coach, some answers can still be about the one before.
  const ownWeeks = weeks.filter((week) => week.relationshipId === relationshipId);
  const weekFrom = (start: string) => ownWeeks.find(({ weekStart }) => weekStart === start);
  /** Only their coach can open it again, and a day that has closed stays closed. */
  const isReviewed = (week: OwnWeek | undefined) =>
    canSave && week !== undefined && week.reviewed && week.weekStart >= openDays.from;
  // Without a week to answer for: none has ended yet, or the coach has reviewed them.
  const lastReviewed = ownWeeks.filter(isReviewed).map(({ weekStart }) => weekStart).sort().at(-1);
  // With an earlier one, if something was typed there and not sent.
  const formWeeks = [
    ...new Set([...unsentWeeks, ...(due ? [due.weekStart] : lastReviewed ? [lastReviewed] : [])]),
  ].sort();
  // It is what the day is for when the week has just ended, on its last day or the next.
  const weeklyFirst =
    due !== null && !due.checkin && today <= addDays(due.weekStart, 7);

  const options = {
    // Offline it fails at once instead of waiting for a connection: a save that
    // waits could arrive when the day means something else.
    networkMode: "always",
    // What was sent is health data too.
    gcTime: 0,
    onSuccess: () => toast.success(message("draftForm.saved"), { id: "saved" }),
    onError: (error: { data?: { domainErrorCode?: string | null } | null }) => {
      report(error);
      // It can have closed because a new week started here.
      if (error.data?.domainErrorCode?.endsWith("_NOT_OPEN")) readDeviceDate();
      // The coaching may have ended.
      void checkin.week.invalidate();
    },
  } as const;
  const saveDay = api.checkin.saveDay.useMutation({
    ...options,
    // Home shows it. Also after a failure: only the answer may be lost.
    onSettled: () => void checkin.latestWeight.invalidate(),
  });
  const saveWeek = api.checkin.saveWeek.useMutation(options);
  /** After a save. If the coaching has ended there is nothing to read, and it is stored. */
  const readAgain = () =>
    checkin.week
      .refetch(undefined, { type: "active" }, { throwOnError: true })
      .then(() => true, saysNoCoach);
  /** The latest `updatedAt` that was read for a week. */
  const lastRead = (weekStart: string) =>
    queryClient
      .getQueriesData<OwnWeek>({ queryKey: getQueryKey(api.checkin.week) })
      .flatMap(([, week]) =>
        week?.relationshipId === relationshipId ? [week, ...(week.report ? [week.report] : [])] : []
      )
      .flatMap((week) =>
        week.weekStart === weekStart && week.checkin ? [week.checkin.updatedAt] : []
      )
      .sort()
      .at(-1) ?? null;
  /** So the page shows what was stored, also when the week can't be read again. */
  const noteSaved = (date: string, values: Partial<DayValues>) =>
    queryClient.setQueriesData<OwnWeek>({ queryKey: getQueryKey(api.checkin.week) }, (week) => {
      if (week?.weekStart !== startOf(date)) return week;
      const before = week.days.find(({ localDate }) => localDate === date);
      const others = week.days.filter((row) => row !== before);
      return {
        ...week,
        days: [...others, { ...NOTHING_LOGGED, ...before, ...values, localDate: date }],
      };
    });

  const weekForms = formWeeks.map((weekStart) => {
    const isDue = weekStart === due?.weekStart;
    // What they sent is not known yet.
    if (!isDue && !weekFrom(weekStart)) return null;
    const saved = (isDue ? due.checkin : weekFrom(weekStart)?.checkin) ?? null;
    const updatedAt = saved?.updatedAt ?? null;
    const draft = weekDrafts[weekStart];
    const form = `${relationshipId} ${weekStart}`;
    const isSaving = drafts.isSaving(form);
    return (
      <WeekForm
        key={form}
        weekStart={weekStart}
        isOver={!isDue}
        saved={saved}
        isNewer={draft !== undefined && draft.over !== updatedAt && !isSaving}
        typed={draft?.typed ?? {}}
        setTyped={(change) => drafts.typeWeek(relationshipId, weekStart, updatedAt, change)}
        stillSaving={isSaving}
        disabled={!canSave}
        isReviewed={isReviewed(weekFrom(weekStart))}
        save={(answers) =>
          drafts.whileSaving(form, async () => {
            await saveWeek.mutateAsync({ ...answers, relationshipId, updatedAt });
            const isRead = await readAgain();
            drafts.rebaseWeek(relationshipId, weekStart, lastRead(weekStart));
            return isRead;
          })
        }
      />
    );
  });
  // Typed for a coach they no longer have. It can be copied, and is sent to nobody.
  const earlierForms = Object.entries(drafts.weeks)
    .filter(([earlier]) => earlier !== relationshipId)
    .flatMap(([earlier, weeks]) =>
      Object.entries(weeks).map(([weekStart, { typed, over }]) => (
        <WeekForm
          key={`${earlier} ${weekStart}`}
          weekStart={weekStart}
          isOver
          isEarlier
          saved={null}
          typed={typed}
          setTyped={(change) => drafts.typeWeek(earlier, weekStart, over, change)}
          stillSaving={drafts.isSaving(`${earlier} ${weekStart}`)}
          disabled
          isReviewed={false}
          save={() => Promise.resolve(false)}
        />
      ))
    );
  const dayCard = (
    <Card key="day">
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
            <Notes
              day={day}
              openDays={openDays}
              sharedFrom={week.sharedFrom}
              isReviewed={isReviewed(week)}
            />
            <DayForm
              key={day}
              date={day}
              saved={week.days.find(({ localDate }) => localDate === day) ?? null}
              targets={week.targets}
              cardio={week.summary.cardioMinutes}
              typed={drafts.days[day] ?? {}}
              setTyped={(change) => drafts.typeDay(day, today, change)}
              stillSaving={drafts.isSaving(day)}
              disabled={!canSave}
              isReviewed={isReviewed(week)}
              save={(values) =>
                drafts.whileSaving(day, async () => {
                  await saveDay.mutateAsync({ date: day, values });
                  noteSaved(day, values);
                  drafts.stayOn(day, today);
                  return readAgain();
                })
              }
            />
          </>
        )}
      </CardContent>
    </Card>
  );
  // One list, so a form that moves keeps the focus.
  const forms = [
    ...(weeklyFirst ? [...weekForms, dayCard] : [dayCard, ...weekForms]),
    ...earlierForms,
  ];
  return (
    <>
      {forms}
      {week && <Numbers week={week} />}
    </>
  );
}

/** The week of the chosen day. */
function Numbers({ week }: { week: OwnWeek }) {
  const t = useTranslations("week");
  const { locale } = useLocaleChoice();
  const end = addDays(week.weekStart, 6);
  return (
    <Card>
      <CardHeader>
        <CardTitle role="heading" aria-level={2} className="leading-snug">
          {t("title", { range: formatPlainRange(locale, week.weekStart, end) })}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <WeekNumbers week={week} sharedFrom={week.sharedFrom} />
      </CardContent>
    </Card>
  );
}

/** What to know about the chosen day before logging it. */
function Notes({
  day,
  openDays: { from, to },
  sharedFrom,
  isReviewed,
}: Pick<OwnWeek, "openDays" | "sharedFrom"> & { day: string; isReviewed: boolean }) {
  const t = useTranslations("checkin");
  const failure = useTranslations("failure");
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
      {isReviewed && (
        <p role="status" className="text-sm">
          {failure("weekReviewed")}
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
