import { useTranslations } from "use-intl";

import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";
import { useReportFailure } from "@/hooks/use-report-failure";
import { api } from "@/lib/trpc";

/** Ends the coaching of a client, after a question. */
export function EndClient({
  clientId,
  name,
  disabled = false,
  onEnded,
}: {
  clientId: string;
  name: string;
  disabled?: boolean;
  onEnded?: () => void;
}) {
  const t = useTranslations("clients");
  const confirm = useConfirm();
  const report = useReportFailure();
  const { coach } = api.useUtils();
  const end = api.coach.clients.end.useMutation({
    // Offline it fails at once instead of waiting for a connection.
    networkMode: "always",
    onSuccess: () => {
      onEnded?.();
      return Promise.all([coach.clients.list.invalidate(), coach.reviews.inbox.invalidate()]);
    },
    onError: (error) => {
      report(error);
      // The client may have ended it first.
      void coach.clients.invalidate();
      void coach.reviews.inbox.invalidate();
    },
  });

  return (
    <Button
      variant="outline"
      size="sm"
      disabled={disabled || end.isPending}
      onClick={async () => {
        const yes = await confirm({
          title: t("endTitle", { client: name }),
          description: t("endBody"),
          confirmLabel: t("end"),
          destructive: true,
        });
        if (yes) end.mutate({ clientId });
      }}
    >
      {t("end")}
    </Button>
  );
}
