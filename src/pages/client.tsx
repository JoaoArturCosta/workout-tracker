import type { ReactNode } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { useTranslations } from "use-intl";

import { ClientTabs } from "@/components/coaching/client-tabs";
import { EndClient } from "@/components/coaching/end-client";
import { Terms } from "@/components/coaching/terms";
import { ReadStatus } from "@/components/read-status";
import { SignInRequired } from "@/components/sign-in-required";
import { failureKey } from "@/lib/i18n/failure-key";
import { useSession } from "@/lib/session-client";
import { api } from "@/lib/trpc";

/** What a coach sees of one client. */
export default function ClientPage({ clientId }: { clientId: string }) {
  const t = useTranslations("client");
  const failure = useTranslations("failure");
  const navigate = useNavigate();
  const session = useSession();
  const query = api.coach.clients.get.useQuery(
    { clientId },
    // The client can end the coaching at any time, so ask again on each visit.
    { enabled: session.status === "authenticated", staleTime: 0 }
  );

  if (session.status === "unauthenticated") {
    return <SignInRequired>{t("signIn")}</SignInRequired>;
  }

  // A refusal wins over an earlier answer: the coach has lost the access.
  const refused = [400, 403, 404].includes(query.error?.data?.httpStatus ?? 0);
  const client = refused ? undefined : query.data;
  let page: ReactNode;
  if (refused || client === null) {
    // An address that holds no id is nobody's client.
    const key = refused
      ? failureKey(query.error, { overrides: { BAD_REQUEST: "clientNotFound" } })
      : "clientNotFound";
    page = <p>{failure(key)}</p>;
  } else if (!client) {
    page = <ReadStatus what="client" query={query} />;
  } else {
    const name = client.name ?? t("unnamed");
    page = (
      <>
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 space-y-1 break-words">
            <h1 className="text-3xl font-bold">{name}</h1>
            <p className="text-sm text-muted-foreground">{client.email}</p>
          </div>
          <EndClient
            clientId={clientId}
            name={name}
            onEnded={() => void navigate({ to: "/coach", replace: true })}
          />
        </header>
        <Terms startDate={client.startDate} checkinWeekday={client.checkinWeekday} />
        <ClientTabs clientId={clientId} />
      </>
    );
  }

  return (
    <div className="container mx-auto max-w-4xl space-y-6 p-4 sm:p-6">
      <Link
        to="/coach"
        className="inline-flex items-center gap-1 text-sm text-muted-foreground underline-offset-4 hover:underline"
      >
        <ArrowLeft className="h-4 w-4" />
        {t("back")}
      </Link>
      {page}
    </div>
  );
}
