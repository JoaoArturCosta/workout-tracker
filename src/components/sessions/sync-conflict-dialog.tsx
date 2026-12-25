import { useState } from "react";
import { useTranslations } from "use-intl";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { blockKey, failureKey, type FailureKey } from "@/lib/i18n/failure-key";
import type { Block } from "@/lib/offline-workouts/models";
import { exportLocalCopy } from "./export-local-copy";

interface SyncConflictDialogProps {
  sessionId: string;
  /** Null when the server never refused the change but keeps failing on it. */
  block: Block | null;
  onUseServerVersion: () => Promise<void>;
}

type State =
  | { type: "idle" | "exporting" | "resolving" }
  | { type: "failed"; reason: FailureKey };

export function SyncConflictDialog({ sessionId, block, onUseServerVersion }: SyncConflictDialogProps) {
  const t = useTranslations("sync");
  const tFailure = useTranslations("failure");
  const confirm = useConfirm();
  const [state, setState] = useState<State>({ type: "idle" });
  const busy = state.type === "exporting" || state.type === "resolving";
  const run = async (type: "exporting" | "resolving", action: () => Promise<void>) => {
    setState({ type });
    try {
      await action();
      setState({ type: "idle" });
    } catch (error) {
      setState({ type: "failed", reason: failureKey(error, { fallback: type === "exporting" ? "storage" : undefined }) });
    }
  };
  const resolve = async () => {
    const yes = await confirm({
      title: t("useServerTitle"),
      description: t("useServerBody"),
      confirmLabel: t("useServer"),
      destructive: true,
    });
    if (yes) await run("resolving", onUseServerVersion);
  };

  return (
    <Card className="border-destructive" data-testid="sync-conflict-dialog">
      <CardHeader><CardTitle>{t(block ? "conflict" : "problem")}</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">{tFailure(block ? blockKey(block) : "serverFailing")} {t("advice")}</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" disabled={busy} onClick={() => void run("exporting", () => exportLocalCopy(sessionId))}>{t("exportCopy")}</Button>
          <Button disabled={busy} onClick={() => void resolve()}>{t(state.type === "resolving" ? "loading" : "useServer")}</Button>
        </div>
        {state.type === "failed" && <p role="alert" className="text-sm text-destructive">{tFailure(state.reason)}</p>}
      </CardContent>
    </Card>
  );
}
