import { useId, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { ChevronRight, Users } from "lucide-react";
import { useTranslations } from "use-intl";

import { ClientRefused } from "@/components/coaching/client-refused";
import { CoachOnly } from "@/components/coaching/coach-only";
import { lostAccess } from "@/components/coaching/lost-access";
import { useLocaleChoice } from "@/components/locale-provider";
import { ReadStatus } from "@/components/read-status";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useOnline } from "@/hooks/use-online";
import { addDays } from "@/lib/coaching/weeks";
import { FRESH } from "@/lib/fresh";
import { formatPlainDate, formatPlainRange } from "@/lib/i18n/format";
import { api, type RouterOutputs } from "@/lib/trpc";
import { cn } from "@/lib/utils";

type InboxRow = RouterOutputs["coach"]["reviews"]["inbox"][number];
type InboxWeek = NonNullable<InboxRow["week"]>;

const GROUP_OF = {
  ready: "ready",
  changed: "ready",
  unpublished: "ready",
  waiting: "waiting",
  reviewed: "upToDate",
} as const satisfies Record<InboxWeek["status"], string>;

const groupOf = ({ week }: InboxRow) => (week ? GROUP_OF[week.status] : "upToDate");

/** The week of each client that most needs a look, for the coach. */
export default function InboxPage() {
  return (
    <CoachOnly>
      <Inbox />
    </CoachOnly>
  );
}

function Inbox() {
  const t = useTranslations("inbox");
  const clients = useTranslations("clients");
  const readStatus = useTranslations("readStatus");
  const online = useOnline();
  const inbox = api.coach.reviews.inbox.useQuery(undefined, FRESH);
  const rows = lostAccess(inbox) ? undefined : inbox.data;
  const inGroup = (group: ReturnType<typeof groupOf>) =>
    (rows ?? []).filter((row) => groupOf(row) === group);
  const ready = inGroup("ready");

  let list: ReactNode;
  if (lostAccess(inbox)) {
    list = <ClientRefused error={inbox.error} />;
  } else if (!rows) {
    list = online && <ReadStatus what="inbox" query={inbox} />;
  } else if (rows.length === 0) {
    list = <NoClients />;
  } else {
    list = (
      <>
        {ready.length === 0 && (
          <div className="space-y-1 rounded-lg border border-dashed p-4">
            <p className="font-semibold">{t("nothing")}</p>
            <p className="text-sm text-muted-foreground">{t("nothingBody")}</p>
          </div>
        )}
        <Group title={t("ready")} rows={ready} />
        <Group title={t("waiting")} rows={inGroup("waiting")} />
        <Group title={t("upToDate")} rows={inGroup("upToDate")} />
      </>
    );
  }
  return (
    <>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-bold">{clients("title")}</h1>
        <Link to="/coach/clients" className={buttonVariants({ variant: "outline" })}>
          {t("allClients")}
        </Link>
      </header>
      {!online && (
        <p role="status" className="text-sm text-muted-foreground">
          {readStatus("inbox.offline")}
        </p>
      )}
      {list}
    </>
  );
}

/** For a coach without an Active client. Without it a new coach finds no way on. */
function NoClients() {
  const t = useTranslations("inbox");
  const clients = useTranslations("clients");
  const { data = [] } = api.coach.clients.list.useQuery(undefined, { staleTime: 0 });
  const open = data.filter(
    ({ status, inviteExpiresAt }) =>
      status === "Invited" && inviteExpiresAt && new Date(inviteExpiresAt) > new Date()
  ).length;
  return (
    <Card className="border-dashed">
      <CardContent className="space-y-3 text-center">
        <Users className="mx-auto h-10 w-10 text-muted-foreground" />
        <h2 className="font-semibold">{clients("empty")}</h2>
        {open > 0 && <p className="text-sm">{t("openInvites", { count: open })}</p>}
        <p className="mx-auto max-w-md text-sm text-muted-foreground">{clients("emptyBody")}</p>
        <Link to="/coach/clients" className={buttonVariants()}>{clients("invite")}</Link>
      </CardContent>
    </Card>
  );
}

function Group({ title, rows }: { title: string; rows: InboxRow[] }) {
  const id = useId();
  if (rows.length === 0) return null;
  return (
    <section aria-labelledby={id} className="space-y-3">
      <h2 id={id} className="text-lg font-semibold">
        {title} <span className="font-normal text-muted-foreground">{rows.length}</span>
      </h2>
      <ul className="divide-y rounded-lg border">
        {rows.map((row) => (
          <ClientRow key={row.clientId} row={row} />
        ))}
      </ul>
    </section>
  );
}

const ROW = "flex items-center rounded-lg gap-4 p-4 hover:bg-accent";
const MORE = "text-sm underline underline-offset-4";

function ClientRow({ row: { clientId, name, week, firstWeekEnds, older, newer } }: { row: InboxRow }) {
  const t = useTranslations("inbox");
  const { locale } = useLocaleChoice();
  const hasMore = newer !== null || older.length > 0;
  return (
    <li>
      {week ? (
        <WeekLink clientId={clientId} week={week} name={name} />
      ) : (
        <Link to="/coach/clients/$clientId" params={{ clientId }} className={ROW}>
          <Columns
            title={name}
            when={t("firstWeek")}
            state={firstWeekEnds && t("firstWeekEnds", { date: formatPlainDate(locale, firstWeekEnds) })}
          />
        </Link>
      )}
      {hasMore && (
        <div className="space-y-2 px-4 pt-2 pb-4">
          {newer && (
            <p>
              <Link
                to="/coach/clients/$clientId/weeks/$weekStart"
                params={{ clientId, weekStart: newer.weekStart }}
                className={MORE}
              >
                {t("newer", { range: weekRange(locale, newer.weekStart) })}
              </Link>
            </p>
          )}
          {older.length > 0 && (
            <details>
              <summary className={cn(MORE, "w-fit cursor-pointer")}>
                {t("older", { count: older.length })}
              </summary>
              <ul className="mt-2 divide-y rounded-lg border">
                {older.map((one) => (
                  <li key={one.weekStart}>
                    <WeekLink clientId={clientId} week={one} />
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
    </li>
  );
}

const weekRange = (locale: Parameters<typeof formatPlainRange>[0], weekStart: string) =>
  formatPlainRange(locale, weekStart, addDays(weekStart, 6));

/** The whole row leads to the review of the week. */
function WeekLink({ clientId, week, name }: { clientId: string; week: InboxWeek; name?: string }) {
  const t = useTranslations("inbox");
  const review = useTranslations("review");
  const { locale } = useLocaleChoice();
  const { weekStart, status, checkin, daysLogged, draft, reopened } = week;
  const range = weekRange(locale, weekStart);
  const isUrgent = status === "changed" || status === "unpublished";
  let state: string | null = null;
  if (isUrgent || status === "reviewed") state = t(status);
  else if (reopened) state = t(status === "waiting" ? "reopenedNoChange" : "reopened");
  const facts = status !== "reviewed" && [
    checkin ? null : t("checkinNotSent"),
    daysLogged === null ? null : t("daysLogged", { count: daysLogged }),
  ].filter(Boolean).join(" · ");
  return (
    <Link
      to="/coach/clients/$clientId/weeks/$weekStart"
      params={{ clientId, weekStart }}
      className={ROW}
    >
      <Columns
        title={name ?? range}
        badge={draft && <Badge variant="outline">{review("state.draft")}</Badge>}
        when={name === undefined ? null : range}
        state={state}
        isUrgent={isUrgent}
        facts={facts}
      />
    </Link>
  );
}

/** Beside each other where there is room, and below each other on a phone. */
function Columns({
  title,
  badge,
  when,
  state,
  isUrgent = false,
  facts,
}: {
  title: string;
  badge?: ReactNode;
  when: string | null;
  state: string | null;
  isUrgent?: boolean;
  facts?: ReactNode;
}) {
  return (
    <>
      <div className="grid min-w-0 flex-1 gap-1 text-sm sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] sm:gap-4">
        <div className="min-w-0 space-y-1">
          <p className="flex flex-wrap items-center gap-2 text-base font-medium">
            <span className="min-w-0 break-words">{title}</span>
            {badge}
          </p>
          {when && <p>{when}</p>}
        </div>
        <div className="min-w-0 space-y-1 self-center">
          {state && (
            <p className={isUrgent ? "font-medium text-amber-800 dark:text-amber-400" : "text-muted-foreground"}>
              {state}
            </p>
          )}
          {facts && <p className="text-muted-foreground">{facts}</p>}
        </div>
      </div>
      <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground" />
    </>
  );
}
