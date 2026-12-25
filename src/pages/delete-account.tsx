import { useId, useState } from "react";
import { useTranslations } from "use-intl";

import { SignInRequired } from "@/components/sign-in-required";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { failureKey, type FailureKey } from "@/lib/i18n/failure-key";
import { leaveDeletedAccount, useSession } from "@/lib/session-client";
import { api } from "@/lib/trpc";

const GOES = ["goesIdentity", "goesTraining", "goesCoach", "goesDevices"] as const;
const STAYS = [
  "staysNames",
  "staysExercises",
  "staysRecord",
  "staysBackup",
  "staysSignedOut",
] as const;

/** Where a person deletes their account, after reading what goes and what stays. */
export default function DeleteAccountPage() {
  const t = useTranslations("deleteAccount");
  const session = useSession();
  const [asking, setAsking] = useState(false);

  if (session.status === "unauthenticated") {
    return <SignInRequired>{t("signIn")}</SignInRequired>;
  }
  return (
    <div className="container mx-auto max-w-2xl space-y-6 p-4 sm:p-6">
      <div className="space-y-2">
        <h1 className="text-3xl font-bold">{t("title")}</h1>
        <p className="text-muted-foreground">{t("intro")}</p>
      </div>
      <Facts title={t("goesTitle")} facts={GOES.map((fact) => t(fact))} />
      <Facts title={t("staysTitle")} facts={STAYS.map((fact) => t(fact))} />
      <Button
        variant="destructive"
        disabled={session.status !== "authenticated"}
        onClick={() => setAsking(true)}
      >
        {t("open")}
      </Button>
      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent>
          <Confirmation onCancel={() => setAsking(false)} />
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Facts({ title, facts }: { title: string; facts: string[] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle role="heading" aria-level={2}>
          {title}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="list-disc space-y-2 pl-5 text-sm">
          {facts.map((fact) => (
            <li key={fact}>{fact}</li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

const plain = (word: string) => word.trim().toLocaleUpperCase();

/** Its state goes with the dialog, so every question starts empty. */
function Confirmation({ onCancel }: { onCancel: () => void }) {
  const t = useTranslations("deleteAccount");
  const tConfirm = useTranslations("confirm");
  const tFailure = useTranslations("failure");
  const id = useId();
  const [typed, setTyped] = useState("");
  const [failure, setFailure] = useState<FailureKey | null>(null);
  const remove = api.account.delete.useMutation({
    // Offline it fails at once. It must never wait and run later.
    networkMode: "always",
    onMutate: () => setFailure(null),
    onSuccess: leaveDeletedAccount,
    onError: (error) => setFailure(failureKey(error)),
  });
  const matches = plain(typed) === plain(t("word"));
  // Also after the answer, until the page goes away.
  const busy = remove.isPending || remove.isSuccess;

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (matches && !busy) remove.mutate();
      }}
    >
      <DialogHeader>
        <DialogTitle className="leading-snug">{t("confirmTitle")}</DialogTitle>
        <DialogDescription>{t("confirmBody")}</DialogDescription>
      </DialogHeader>
      <Field>
        <FieldLabel htmlFor={id}>{t("typeWord", { word: t("word") })}</FieldLabel>
        <Input
          id={id}
          value={typed}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          onChange={({ target }) => setTyped(target.value)}
        />
      </Field>
      {failure && (
        <p role="alert" className="text-sm text-destructive">
          {tFailure(failure)}
        </p>
      )}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>
          {tConfirm("cancel")}
        </Button>
        <Button type="submit" variant="destructive" disabled={!matches || busy}>
          {t(busy ? "deleting" : "confirm")}
        </Button>
      </div>
    </form>
  );
}
