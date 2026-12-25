import type { ReactNode } from "react";
import { useTranslations } from "use-intl";

import { ReadStatus } from "@/components/read-status";
import { SignInRequired } from "@/components/sign-in-required";
import { useCoachingStatus } from "@/hooks/use-coaching-status";
import { useSession } from "@/lib/session-client";

/** A page about all clients of a coach, or why this person does not see it. */
export function CoachOnly({ title, children }: { title: string; children: ReactNode }) {
  const t = useTranslations("clients");
  const failure = useTranslations("failure");
  const session = useSession();
  const status = useCoachingStatus();

  if (session.status === "unauthenticated") {
    return <SignInRequired>{t("signIn")}</SignInRequired>;
  }
  return (
    <div className="container mx-auto max-w-4xl space-y-6 p-4 sm:p-6">
      {status.data?.coach ? (
        children
      ) : (
        <>
          <h1 className="text-3xl font-bold">{title}</h1>
          {status.data ? (
            <p>{failure("notACoach")}</p>
          ) : (
            <ReadStatus what="clients" query={status} />
          )}
        </>
      )}
    </div>
  );
}
