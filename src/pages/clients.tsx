import { useId, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { UserPlus, Users } from "lucide-react";
import { useTranslations } from "use-intl";

import { EndClient } from "@/components/coaching/end-client";
import { InviteForm, type InviteValues } from "@/components/coaching/invite-form";
import { Terms } from "@/components/coaching/terms";
import { CopyLink } from "@/components/copy-link";
import { useLocaleChoice } from "@/components/locale-provider";
import { ReadStatus } from "@/components/read-status";
import { SignInRequired } from "@/components/sign-in-required";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useConfirm } from "@/components/ui/confirm";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useCoachingStatus } from "@/hooks/use-coaching-status";
import { useOnline } from "@/hooks/use-online";
import { useReportFailure } from "@/hooks/use-report-failure";
import { formatDate, formatPlainDate } from "@/lib/i18n/format";
import { useSession } from "@/lib/session-client";
import { api, type RouterOutputs } from "@/lib/trpc";

type Client = RouterOutputs["coach"]["clients"]["list"][number];
type InviteLink = RouterOutputs["coach"]["invites"]["create"];

const GROUPS = [
  { status: "Active", title: "active" },
  { status: "Invited", title: "invited" },
  { status: "Ended", title: "ended" },
] as const;

export default function ClientsPage() {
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
        <Clients />
      ) : (
        <>
          <h1 className="text-3xl font-bold">{t("title")}</h1>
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

const FORMS = {
  create: { title: "createTitle", submit: "create" },
  edit: { title: "editTitle", submit: "save" },
  reinvite: { title: "reinviteTitle", submit: "create" },
} as const;
type OpenForm = { kind: "create" } | { kind: "edit" | "reinvite"; client: Client };

function Clients() {
  const t = useTranslations("clients");
  const form = useTranslations("inviteForm");
  const readStatus = useTranslations("readStatus");
  const online = useOnline();
  // A client accepts or ends elsewhere, so ask again on each visit.
  const clients = api.coach.clients.list.useQuery(undefined, { staleTime: 0 });
  const { coach } = api.useUtils();
  const report = useReportFailure();
  const [open, setOpen] = useState<OpenForm | null>(null);
  /** The server cannot show a link again, so it lives here until it is closed. */
  const [link, setLink] = useState<
    (InviteLink & { client: string; replaced: boolean }) | null
  >(null);

  const refresh = () => coach.clients.list.invalidate();
  const options = {
    // Offline a change fails at once instead of waiting for a connection.
    networkMode: "always",
    onError: (error: unknown) => {
      report(error);
      // Another device may have changed the row.
      void refresh();
    },
  } as const;
  const create = api.coach.invites.create.useMutation({
    ...options,
    onSuccess: (made, { label }) => showLink(made, label),
  });
  const update = api.coach.invites.update.useMutation({
    ...options,
    onSuccess: () => {
      setOpen(null);
      return refresh();
    },
  });
  const reinvite = api.coach.invites.reinvite.useMutation(options);
  const renew = api.coach.invites.renew.useMutation(options);
  const cancel = api.coach.invites.cancel.useMutation({
    ...options,
    onSuccess: (_ok, { relationshipId }) => {
      setLink((shown) => (shown?.relationshipId === relationshipId ? null : shown));
      return refresh();
    },
  });
  const pending = [create, update, reinvite, renew, cancel].some(
    ({ isPending }) => isPending
  );

  const showLink = (made: InviteLink, client: string, replaced = false) => {
    setLink({ ...made, client, replaced });
    setOpen(null);
    return refresh();
  };
  const submit = (values: InviteValues) => {
    if (open?.kind === "create") return create.mutate(values);
    if (!open) return;
    const { relationshipId, label } = open.client;
    if (open.kind === "edit") return update.mutate({ relationshipId, ...values });
    reinvite.mutate(
      { relationshipId, startDate: values.startDate },
      { onSuccess: (made) => showLink(made, label) }
    );
  };

  return (
    <>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-bold">{t("title")}</h1>
        <Button onClick={() => setOpen({ kind: "create" })}>
          <UserPlus className="h-4 w-4" />
          {t("invite")}
        </Button>
      </header>
      {!online && (
        <p role="status" className="text-sm text-muted-foreground">
          {readStatus("clients.offline")}
        </p>
      )}
      {link && (
        <NewLink
          // Another link starts at its own beginning.
          key={link.token}
          link={link}
          onClose={() => setLink(null)}
        />
      )}
      {!clients.data ? (
        online && <ReadStatus what="clients" query={clients} />
      ) : clients.data.length === 0 ? (
        <Card className="border-dashed">
          <CardContent className="space-y-2 text-center">
            <Users className="mx-auto h-10 w-10 text-muted-foreground" />
            <h2 className="font-semibold">{t("empty")}</h2>
            <p className="mx-auto max-w-md text-sm text-muted-foreground">{t("emptyBody")}</p>
          </CardContent>
        </Card>
      ) : (
        GROUPS.map(({ status, title }) => {
          const rows = clients.data.filter((client) => client.status === status);
          return (
            rows.length > 0 && (
              <Group key={status} title={t(title)} count={rows.length}>
                {rows.map((client) => (
                  <ClientRow
                    key={client.relationshipId}
                    client={client}
                    pending={pending}
                    onEdit={() => setOpen({ kind: "edit", client })}
                    onReinvite={() => setOpen({ kind: "reinvite", client })}
                    onNewLink={() =>
                      renew.mutate(
                        { relationshipId: client.relationshipId },
                        { onSuccess: (made) => showLink(made, client.label, true) }
                      )
                    }
                    onCancel={() => cancel.mutate({ relationshipId: client.relationshipId })}
                  />
                ))}
              </Group>
            )
          );
        })
      )}
      {open && (
        <Dialog open onOpenChange={() => setOpen(null)}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>
                {form(FORMS[open.kind].title, {
                  client: open.kind === "create" ? "" : open.client.label,
                })}
              </DialogTitle>
            </DialogHeader>
            <InviteForm
              initial={open.kind === "create" ? undefined : open.client}
              onlyDate={open.kind === "reinvite"}
              submitLabel={FORMS[open.kind].submit}
              pending={pending}
              onSubmit={submit}
            />
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}

function NewLink({
  link: { client, token, inviteExpiresAt, replaced },
  onClose,
}: {
  link: InviteLink & { client: string; replaced: boolean };
  onClose: () => void;
}) {
  const t = useTranslations("clients");
  const { locale } = useLocaleChoice();
  return (
    <Card>
      <CardHeader>
        <CardTitle role="heading" aria-level={2} className="leading-snug">
          {t("linkFor", { client })}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {replaced && <p className="text-sm">{t("linkReplaced")}</p>}
        <p className="text-sm text-muted-foreground">
          {t("linkOnce", { date: formatDate(locale, new Date(inviteExpiresAt)) })}
        </p>
        <CopyLink url={`${window.location.origin}/invite/${token}`} />
        <Button variant="outline" size="sm" onClick={onClose}>
          {t("linkDone")}
        </Button>
      </CardContent>
    </Card>
  );
}

function Group({
  title,
  count,
  children,
}: {
  title: string;
  count: number;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="space-y-3">
      <h2 id={id} className="text-lg font-semibold">
        {title} <span className="font-normal text-muted-foreground">{count}</span>
      </h2>
      <ul className="space-y-3">{children}</ul>
    </section>
  );
}

function ClientRow({
  client: { clientId, status, label, name, email, inviteExpiresAt, nextPaymentDate, ...terms },
  pending,
  onEdit,
  onReinvite,
  onNewLink,
  onCancel,
}: {
  client: Client;
  pending: boolean;
  onEdit: () => void;
  onReinvite: () => void;
  onNewLink: () => void;
  onCancel: () => void;
}) {
  const t = useTranslations("clients");
  const { locale } = useLocaleChoice();
  const confirm = useConfirm();
  const expiry = inviteExpiresAt && new Date(inviteExpiresAt);
  const action = { size: "sm", variant: "outline", disabled: pending } as const;

  const askToCancel = async () => {
    const yes = await confirm({
      title: t("cancelTitle", { client: label }),
      description: t("cancelBody"),
      confirmLabel: t("cancel"),
      destructive: true,
    });
    if (yes) onCancel();
  };
  return (
    <li className="space-y-3 rounded-lg border p-4">
      <div className="min-w-0 break-words">
        {clientId ? (
          <>
            <Link
              to="/coach/clients/$clientId"
              params={{ clientId }}
              className="font-medium underline underline-offset-4"
            >
              {name ?? label}
            </Link>
            <p className="text-sm text-muted-foreground">
              {[name === null ? null : label, email].filter(Boolean).join(" · ")}
            </p>
          </>
        ) : (
          <p className="font-medium">{label}</p>
        )}
      </div>
      <Terms startDate={terms.startDate} checkinWeekday={terms.checkinWeekday} />
      {nextPaymentDate && (
        <p className="text-sm">
          {t("nextPayment", { date: formatPlainDate(locale, nextPaymentDate) })}
        </p>
      )}
      {expiry && (
        <p className="text-sm text-muted-foreground">
          {t(expiry > new Date() ? "linkUntil" : "linkExpired", {
            date: formatDate(locale, expiry),
          })}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {status === "Invited" && (
          <>
            <Button {...action} onClick={onNewLink}>{t("newLink")}</Button>
            <Button {...action} onClick={onEdit}>{t("edit")}</Button>
            <Button {...action} onClick={() => void askToCancel()}>{t("cancel")}</Button>
          </>
        )}
        {status === "Ended" && (
          <Button {...action} onClick={onReinvite}>{t("reinvite")}</Button>
        )}
        {clientId && (
          <EndClient clientId={clientId} name={name ?? label} disabled={pending} />
        )}
      </div>
    </li>
  );
}
