import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
  | { type: "failed"; message: string };

const explain = (block: Block | null) => {
  if (!block) {
    return "The server keeps failing to save a change made here. This device will keep trying.";
  }
  return block.kind === "stale"
    ? "The server rejected an offline change, because this workout was changed from another device."
    : `The server rejected an offline change: ${block.message}.`;
};

export function SyncConflictDialog({ sessionId, block, onUseServerVersion }: SyncConflictDialogProps) {
  const confirm = useConfirm();
  const [state, setState] = useState<State>({ type: "idle" });
  const busy = state.type === "exporting" || state.type === "resolving";
  const run = async (type: "exporting" | "resolving", action: () => Promise<void>) => {
    setState({ type });
    try {
      await action();
      setState({ type: "idle" });
    } catch (error) {
      setState({ type: "failed", message: error instanceof Error ? error.message : "Something went wrong" });
    }
  };
  const resolve = async () => {
    const yes = await confirm({
      title: "Use the server version?",
      description: "Changes that did not sync leave this workout. A copy of them stays on this device.",
      confirmLabel: "Use server version",
      destructive: true,
    });
    if (yes) await run("resolving", onUseServerVersion);
  };

  return (
    <Card className="border-destructive" data-testid="sync-conflict-dialog">
      <CardHeader><CardTitle>{block ? "Sync conflict" : "Sync problem"}</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">{explain(block)} Review or export the local copy before using the server version.</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" disabled={busy} onClick={() => void run("exporting", () => exportLocalCopy(sessionId))}>Export local copy</Button>
          <Button disabled={busy} onClick={() => void resolve()}>{state.type === "resolving" ? "Loading…" : "Use server version"}</Button>
        </div>
        {state.type === "failed" && <p role="alert" className="text-sm text-destructive">{state.message}</p>}
      </CardContent>
    </Card>
  );
}
