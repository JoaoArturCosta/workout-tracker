import { useId, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useTranslations } from "use-intl";

import { DraftFields } from "@/components/coaching/draft-fields";
import { useDraftForm, type Typed } from "@/components/coaching/use-draft-form";
import { ValueList } from "@/components/coaching/value-list";
import { useLocaleChoice } from "@/components/locale-provider";
import { message } from "@/components/message";
import { ReadStatus } from "@/components/read-status";
import { SignInRequired } from "@/components/sign-in-required";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { toast } from "@/components/ui/toast";
import { useReportFailure } from "@/hooks/use-report-failure";
import { INTAKE_LIMITS, TARGET_LIMITS } from "@/lib/coaching/limits";
import { IntakeSchema, type IntakeChanges } from "@/lib/coaching/profile";
import { formatPlainDate } from "@/lib/i18n/format";
import { useSession } from "@/lib/session-client";
import { api, type RouterOutputs } from "@/lib/trpc";

type OwnProfile = NonNullable<RouterOutputs["coaching"]["profile"]["get"]>;
type TargetSet = NonNullable<OwnProfile["targets"]["current"]>;
type IntakeName = keyof typeof INTAKE_LIMITS;

const INTAKE_NAMES = Object.keys(INTAKE_LIMITS) as IntakeName[];

/** What a client tells their coach, and the Daily targets the coach set. */
export default function ProfilePage() {
  const t = useTranslations("profile");
  const session = useSession();
  const query = api.coaching.profile.get.useQuery(undefined, {
    enabled: session.status === "authenticated",
    // The coach writes the targets, and either side can end the coaching. Health
    // data does not stay in memory after the page is left.
    staleTime: 0,
    gcTime: 0,
  });

  if (session.status === "unauthenticated") {
    return <SignInRequired>{t("signIn")}</SignInRequired>;
  }
  const profile = query.data;
  return (
    <div className="container mx-auto max-w-2xl space-y-6 p-4 sm:p-6">
      <h1 className="text-3xl font-bold">{t("title")}</h1>
      {profile === undefined ? (
        <ReadStatus what="profile" query={query} />
      ) : profile === null ? (
        <>
          <p>{t("noCoach")}</p>
          <Link to="/" className={buttonVariants({ variant: "outline" })}>
            {t("home")}
          </Link>
        </>
      ) : (
        <>
          <Targets targets={profile.targets} />
          <Intake
            intake={profile.intake}
            readAgain={async () => !(await query.refetch()).isError}
          />
        </>
      )}
    </div>
  );
}

function Targets({ targets: { weeks, current, next } }: Pick<OwnProfile, "targets">) {
  const t = useTranslations("targets");
  const { locale } = useLocaleChoice();
  return (
    <Card>
      <CardHeader>
        <CardTitle role="heading" aria-level={2}>{t("title")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-6">
        <Week title={t("thisWeek")} set={current} />
        {next && (
          <Week title={t("nextWeek", { date: formatPlainDate(locale, weeks.next) })} set={next} />
        )}
      </CardContent>
    </Card>
  );
}

function Week({ title, set }: { title: string; set: TargetSet | null }) {
  const t = useTranslations("targets");
  const { locale } = useLocaleChoice();
  const id = useId();
  const some = set && Object.keys(TARGET_LIMITS).some(
    (name) => set.values[name as keyof typeof TARGET_LIMITS] !== null
  );
  return (
    <section aria-labelledby={id} className="space-y-3">
      <div>
        <h3 id={id} className="font-medium">{title}</h3>
        {set && (
          <p className="text-sm text-muted-foreground">
            {t("setOn", { date: formatPlainDate(locale, set.setOn) })}
          </p>
        )}
      </div>
      {some ? (
        <ValueList limits={TARGET_LIMITS} values={set.values} />
      ) : (
        <p className="text-sm">{t("none")}</p>
      )}
    </section>
  );
}

function Intake({
  intake,
  readAgain,
}: Pick<OwnProfile, "intake"> & { readAgain: () => Promise<boolean> }) {
  const t = useTranslations("profile");
  const report = useReportFailure();
  const [typed, setTyped] = useState<Typed<IntakeName>>({});
  const update = api.coaching.profile.updateIntake.useMutation({
    // Offline it fails at once instead of waiting for a connection.
    networkMode: "always",
    // What was sent is health data too.
    gcTime: 0,
    onSuccess: () => toast.success(message("draftForm.saved"), { id: "saved" }),
    onError: (error) => {
      report(error);
      // The coaching may have ended.
      void readAgain();
    },
  });
  const form = useDraftForm<Required<IntakeChanges>>({
    limits: INTAKE_LIMITS,
    schema: IntakeSchema,
    saved: intake,
    typed,
    setTyped,
    save: async (changes) => {
      await update.mutateAsync(changes);
      return readAgain();
    },
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle role="heading" aria-level={2}>{t("intakeTitle")}</CardTitle>
        <p className="text-sm text-muted-foreground">{t("intakeHelp")}</p>
      </CardHeader>
      <CardContent className="space-y-4">
        <DraftFields form={form} names={INTAKE_NAMES} />
        {!intake && (
          <Link
            to="/"
            className="inline-block text-sm text-muted-foreground underline underline-offset-4"
          >
            {t("skip")}
          </Link>
        )}
      </CardContent>
    </Card>
  );
}
