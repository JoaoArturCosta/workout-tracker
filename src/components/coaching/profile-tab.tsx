import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslations } from "use-intl";

import { TabRefused } from "@/components/coaching/client-refused";
import { DraftFields } from "@/components/coaching/draft-fields";
import { lostAccess } from "@/components/coaching/lost-access";
import { useDraftForm, type Typed } from "@/components/coaching/use-draft-form";
import { ValueList } from "@/components/coaching/value-list";
import { useLocaleChoice } from "@/components/locale-provider";
import { message } from "@/components/message";
import { ReadStatus } from "@/components/read-status";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { toast } from "@/components/ui/toast";
import { useReportFailure } from "@/hooks/use-report-failure";
import { INTAKE_LIMITS, NOTES_LIMITS, TARGET_LIMITS } from "@/lib/coaching/limits";
import {
  CoachNotesSchema,
  TargetValuesSchema,
  type CoachNotesChanges,
  type TargetValues,
} from "@/lib/coaching/profile";
import { formatPlainDate } from "@/lib/i18n/format";
import { api, type RouterOutputs } from "@/lib/trpc";

type Profile = RouterOutputs["coach"]["clients"]["profile"];
type TargetDraft = Typed<keyof TargetValues>;

const NOTES_NAMES = Object.keys(NOTES_LIMITS) as (keyof CoachNotesChanges)[];
const TARGET_NAMES = Object.keys(TARGET_LIMITS) as (keyof TargetValues)[];

/** Every target, also before the first save: a row is all that holds for its week. */
const wholeTargets = (saved: TargetValues | null) =>
  Object.fromEntries(
    TARGET_NAMES.map((name) => [name, saved?.[name] ?? null])
  ) as TargetValues;

/** What the client wrote, what the coach asks of them, and the coach's own notes. */
export function ProfileTab({
  clientId,
  targetsWeek,
}: {
  clientId: string;
  /** The coach came to set the targets of this week, so start there. */
  targetsWeek?: string;
}) {
  const report = useReportFailure();
  const { coach } = api.useUtils();
  const query = api.coach.clients.profile.useQuery(
    { clientId },
    // The client writes too, and can end the coaching. Health data does not stay
    // in memory after the page is left.
    { staleTime: 0, gcTime: 0 }
  );
  const options = {
    // Offline a change fails at once instead of waiting for a connection.
    networkMode: "always",
    // What was sent is health data too.
    gcTime: 0,
    onSuccess: () => toast.success(message("draftForm.saved"), { id: "saved" }),
    onError: (error: unknown) => {
      report(error);
      // The client may have ended the coaching, or a new week has started.
      void coach.clients.invalidate();
      void coach.reviews.inbox.invalidate();
    },
  } as const;
  const setTargets = api.coach.clients.setTargets.useMutation(options);
  const updateNotes = api.coach.clients.updateNotes.useMutation(options);
  const readAgain = async () => !(await query.refetch()).isError;

  if (lostAccess(query)) return <TabRefused clientId={clientId} error={query.error} />;
  if (!query.data) return <ReadStatus what="clientProfile" query={query} />;
  const { intake, notes, targets } = query.data;
  return (
    <div className="space-y-6">
      <Intake intake={intake} />
      <Targets
        targets={targets}
        startWeek={targetsWeek}
        save={async (effectiveFrom, values) => {
          await setTargets.mutateAsync({ clientId, effectiveFrom, values });
          // A reviewed week can now show other targets.
          void coach.reviews.inbox.invalidate();
          return readAgain();
        }}
      />
      <Notes
        notes={notes}
        save={async (changes) => {
          await updateNotes.mutateAsync({ clientId, ...changes });
          // The list shows the payment date.
          void coach.clients.list.invalidate();
          return readAgain();
        }}
      />
    </div>
  );
}

function Section({ title, help, children }: { title: string; help: string; children: ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle role="heading" aria-level={2}>{title}</CardTitle>
        <p className="text-sm text-muted-foreground">{help}</p>
      </CardHeader>
      <CardContent className="space-y-4">{children}</CardContent>
    </Card>
  );
}

function Intake({ intake }: Pick<Profile, "intake">) {
  const t = useTranslations("clientProfile");
  return (
    <Section title={t("intakeTitle")} help={t("intakeHelp")}>
      {intake ? (
        <ValueList limits={INTAKE_LIMITS} values={intake} blank={t("blank")} />
      ) : (
        <p className="text-sm">{t("intakeEmpty")}</p>
      )}
    </Section>
  );
}

function Targets({
  targets: { weeks, current, next },
  startWeek,
  save,
}: Pick<Profile, "targets"> & {
  startWeek?: string;
  save: (effectiveFrom: string, values: TargetValues) => Promise<boolean>;
}) {
  const t = useTranslations("clientProfile");
  const targets = useTranslations("targets");
  const failure = useTranslations("failure");
  const { locale } = useLocaleChoice();
  // A draft belongs to a date, not to "this week", which changes overnight.
  const [drafts, setDrafts] = useState<{ readonly [week: string]: TargetDraft }>({});
  const [picked, setPicked] = useState(startWeek ?? weeks.current);
  const weekButtons = useRef<HTMLDivElement>(null);
  // This also scrolls there. The profile stands above the targets.
  useEffect(() => {
    if (startWeek) weekButtons.current?.focus();
  }, [startWeek]);
  const open = [weeks.current, weeks.next].includes(picked);
  // The week passed while the coach was typing. The draft waits for a week.
  const passed = !open && Object.keys(drafts[picked] ?? {}).length > 0;
  const week = open || passed ? picked : weeks.current;

  const pick = (date: string) => {
    if (passed) {
      setDrafts((now) => ({ ...now, [week]: {}, [date]: { ...now[week], ...now[date] } }));
    }
    setPicked(date);
  };
  const isNext = week === weeks.next;
  const shown = isNext ? next ?? current : current;
  const inherited = isNext && !next && current !== null;
  return (
    <Section title={targets("title")} help={t("targetsHelp")}>
      <div
        ref={weekButtons}
        role="group"
        aria-label={t("week")}
        tabIndex={-1}
        className="flex flex-wrap gap-2 outline-none"
      >
        {([["thisWeek", weeks.current], ["nextWeek", weeks.next]] as const).map(([key, date]) => (
          <Button
            key={key}
            type="button"
            size="sm"
            variant={date === week ? "default" : "outline"}
            aria-pressed={date === week}
            onClick={() => pick(date)}
          >
            {t(key, { date: formatPlainDate(locale, date) })}
          </Button>
        ))}
      </div>
      <p role="status" className="text-sm text-muted-foreground">
        {passed
          ? failure("targetsWeekPassed")
          : inherited
            ? t("inherited")
            : shown
              ? targets("setOn", { date: formatPlainDate(locale, shown.setOn) })
              : targets("none")}
      </p>
      <TargetsForm
        key={week}
        saved={shown?.values ?? null}
        disabled={passed}
        typed={drafts[week] ?? {}}
        setTyped={(change) =>
          setDrafts((now) => ({ ...now, [week]: change(now[week] ?? {}) }))
        }
        save={(values) => save(week, values)}
      />
    </Section>
  );
}

function TargetsForm({
  saved,
  disabled,
  typed,
  setTyped,
  save,
}: {
  saved: TargetValues | null;
  disabled: boolean;
  typed: TargetDraft;
  setTyped: (change: (now: TargetDraft) => TargetDraft) => void;
  save: (values: TargetValues) => Promise<boolean>;
}) {
  const form = useDraftForm<TargetValues>({
    limits: TARGET_LIMITS,
    schema: TargetValuesSchema,
    saved,
    typed,
    setTyped,
    save: (changes) => save({ ...wholeTargets(saved), ...changes }),
  });
  return <DraftFields form={form} names={TARGET_NAMES} disabled={disabled} />;
}

function Notes({
  notes,
  save,
}: Pick<Profile, "notes"> & { save: (changes: CoachNotesChanges) => Promise<boolean> }) {
  const t = useTranslations("clientProfile");
  const [typed, setTyped] = useState<Typed<keyof CoachNotesChanges>>({});
  const form = useDraftForm<Required<CoachNotesChanges>>({
    limits: NOTES_LIMITS,
    schema: CoachNotesSchema,
    saved: notes,
    typed,
    setTyped,
    save,
  });
  return (
    <Section title={t("notesTitle")} help={t("notesHelp")}>
      <DraftFields form={form} names={NOTES_NAMES} />
    </Section>
  );
}
