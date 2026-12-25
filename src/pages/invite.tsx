import { useId, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import type { TRPCClientErrorLike } from "@trpc/client";
import { useTranslations } from "use-intl";

import { ConsentText } from "@/components/coaching/consent-text";
import { Terms } from "@/components/coaching/terms";
import { CopyLink } from "@/components/copy-link";
import { LanguageSwitch } from "@/components/language-switch";
import { useLocaleChoice } from "@/components/locale-provider";
import { ReadStatus } from "@/components/read-status";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { useCoachingStatus } from "@/hooks/use-coaching-status";
import { useReportFailure } from "@/hooks/use-report-failure";
import { useSignIn } from "@/hooks/use-sign-in";
import { CONSENT_VERSION } from "@/lib/coaching";
import { SERVER_CODES } from "@/lib/i18n/failure-key";
import { openedInApp } from "@/lib/in-app-browser";
import { useSession } from "@/lib/session-client";
import { api, type RouterOutputs } from "@/lib/trpc";
import type { AppRouter } from "@/server/api/root";

type Invite = RouterOutputs["coaching"]["invite"]["read"];

/** Reads by POST, so that the token stays out of the addresses that logs keep. */
function useInvite(token: string, account: string | null, enabled: boolean) {
  const { client } = api.useUtils();
  return useQuery<Invite, TRPCClientErrorLike<AppRouter>>({
    queryKey: ["invite", token, account],
    queryFn: () => client.coaching.invite.read.mutate({ token }),
    enabled,
    staleTime: 0,
  });
}

export default function InvitePage({ token }: { token: string }) {
  const session = useSession();
  const account = session.data?.user ?? null;
  const unreachable =
    session.status === "unauthenticated" && session.reason === "unreachable";
  const invite = useInvite(
    token,
    account?.id ?? null,
    session.status !== "loading" && !unreachable
  );
  const status = useCoachingStatus();

  const code = invite.error?.data?.domainErrorCode;
  let page: ReactNode;
  if (unreachable) {
    page = (
      <ReadStatus
        what="invite"
        query={{ data: undefined, isError: false, fetchStatus: "paused", refetch: () => {} }}
      />
    );
  } else if (code === "INVITE_NOT_VALID" || code === "INVITE_EXPIRED") {
    // An accepted invite leaves a link that no longer works.
    const coach = status.data?.relationship?.coachName;
    if (coach) page = <AlreadyCoached coach={coach} />;
    else if (status.isLoading) page = <ReadStatus what="invite" query={status} />;
    else page = <Refused code={code} signedIn={account !== null} />;
  } else if (!invite.data) {
    page = <ReadStatus what="invite" query={invite} />;
  } else if (invite.data.viewer?.problem) {
    page = <Refused code={invite.data.viewer.problem} signedIn />;
  } else {
    page = (
      <OpenInvite
        // New terms need a new agreement.
        key={`${invite.data.startDate} ${invite.data.checkinWeekday}`}
        token={token}
        invite={invite.data}
        onFailure={async () => {
          const [{ data }] = await Promise.all([status.refetch(), invite.refetch()]);
          return data?.relationship != null;
        }}
      />
    );
  }
  return (
    <div className="container mx-auto max-w-2xl space-y-4 p-4 sm:p-6">
      {page}
      {!account && <LanguageSwitch />}
      {account && <SignedInAs account={account.email ?? account.name ?? ""} />}
    </div>
  );
}

function OpenInvite({
  token,
  invite,
  onFailure,
}: {
  token: string;
  invite: Invite;
  /** Reads everything again. True if this person has a coach now. */
  onFailure: () => Promise<boolean>;
}) {
  const t = useTranslations("invite");
  const { coachName, startDate, checkinWeekday, viewer } = invite;
  return (
    <>
      <div className="space-y-4">
        <h1 className="text-2xl font-bold sm:text-3xl">
          {t("title", { coach: coachName })}
        </h1>
        <Terms startDate={startDate} checkinWeekday={checkinWeekday} />
      </div>
      {!viewer && <SignIn>{t("signIn")}</SignIn>}
      <Card>
        <CardContent className="space-y-4">
          <h2 className="font-semibold">{t("whatYouShare")}</h2>
          <ConsentText
            coach={coachName}
            startDate={startDate}
            returning={viewer?.returning ?? false}
          />
          {viewer && <Accept token={token} invite={invite} onFailure={onFailure} />}
        </CardContent>
      </Card>
    </>
  );
}

function Accept({
  token,
  invite: { coachName, startDate, checkinWeekday, consentVersion },
  onFailure,
}: Parameters<typeof OpenInvite>[0]) {
  const t = useTranslations("invite");
  const consent = useTranslations("consent");
  const { locale } = useLocaleChoice();
  const { coaching } = api.useUtils();
  const report = useReportFailure();
  const navigate = useNavigate();
  const [agreed, setAgreed] = useState(false);
  const label = useId();
  const accept = api.coaching.invite.accept.useMutation({
    // Offline it fails at once instead of waiting for a connection.
    networkMode: "always",
    onSuccess: () => {
      void coaching.status.invalidate();
      // The one place that leaves this page after an accept. The link no longer
      // works, so Back must not return to it.
      return navigate({ to: "/profile", replace: true });
    },
    onError: async (error) => {
      // It may have worked, with only the answer lost.
      if (!(await onFailure())) report(error);
    },
  });
  if (consentVersion !== CONSENT_VERSION) {
    return (
      <div className="space-y-3 border-t pt-4">
        <p className="text-sm">{t("outdated")}</p>
        <Button onClick={() => window.location.reload()}>{t("reload")}</Button>
      </div>
    );
  }
  return (
    <div className="space-y-4 border-t pt-4">
      <label className="flex items-start gap-3 text-sm font-medium">
        <Checkbox
          className="mt-0.5"
          aria-labelledby={label}
          checked={agreed}
          onCheckedChange={(checked) => setAgreed(checked === true)}
        />
        <span id={label}>{consent("agree", { coach: coachName })}</span>
      </label>
      <Button
        className="w-full sm:w-auto"
        disabled={!agreed || accept.isPending}
        onClick={() =>
          accept.mutate({
            token,
            consentVersion: CONSENT_VERSION,
            startDate,
            checkinWeekday,
            locale,
            timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          })
        }
      >
        {t("accept")}
      </Button>
    </div>
  );
}

/** Only for someone signed out: on top of a session, Google's account joins it. */
function SignIn({ children }: { children: ReactNode }) {
  const t = useTranslations("invite");
  const common = useTranslations("signIn");
  const signIn = useSignIn();
  return (
    <Card>
      <CardContent className="space-y-4">
        {openedInApp() ? (
          <>
            <h2 className="font-semibold">{t("inAppTitle")}</h2>
            <p className="text-sm text-muted-foreground">{t("inAppBody")}</p>
            <CopyLink url={window.location.href} />
            <Button variant="link" className="h-auto p-0" onClick={() => void signIn()}>
              {t("signInHere")}
            </Button>
          </>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">{children}</p>
            <Button className="w-full sm:w-auto" onClick={() => void signIn()}>
              {common("withGoogle")}
            </Button>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function Refused({
  code,
  signedIn,
}: {
  code: NonNullable<NonNullable<Invite["viewer"]>["problem"]> | "INVITE_NOT_VALID" | "INVITE_EXPIRED";
  signedIn: boolean;
}) {
  const t = useTranslations("invite");
  const failure = useTranslations("failure");
  const otherAccount = code === "OWN_INVITE" || code === "INVITE_FOR_ANOTHER_ACCOUNT";
  return (
    <>
      <h1 className="text-2xl font-bold sm:text-3xl">{t("refusedTitle")}</h1>
      <p>{failure(SERVER_CODES[code])}</p>
      {otherAccount && <p>{t("otherAccount")}</p>}
      {signedIn ? <OpenApp /> : <SignIn>{t("usedBefore")}</SignIn>}
    </>
  );
}

function AlreadyCoached({ coach }: { coach: string }) {
  const t = useTranslations("invite");
  return (
    <>
      <h1 className="text-2xl font-bold sm:text-3xl">{t("alreadyCoached", { coach })}</h1>
      <OpenApp />
    </>
  );
}

function OpenApp() {
  const t = useTranslations("signIn");
  return (
    <Link to="/" className={buttonVariants()}>
      {t("openApp")}
    </Link>
  );
}

function SignedInAs({ account }: { account: string }) {
  const t = useTranslations("invite");
  return (
    <p className="text-sm break-words text-muted-foreground">
      {t("signedInAs", { account })}
    </p>
  );
}
