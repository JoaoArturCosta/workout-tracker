"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { Block } from "@/lib/offline-workouts/models";
import { exportLocalWorkout } from "@/lib/offline-workouts/store";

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

async function download(sessionId: string) {
  const text = await exportLocalWorkout(sessionId);
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `workout-recovery-${sessionId}.txt`;
  link.click();
  URL.revokeObjectURL(url);
}

export function SyncConflictDialog({ sessionId, block, onUseServerVersion }: SyncConflictDialogProps) {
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
  const resolve = () => {
    if (window.confirm("Use the server version? Changes that did not sync leave this workout. A copy of them stays on this device.")) {
      void run("resolving", onUseServerVersion);
    }
  };

  return (
    <Card className="border-destructive" data-testid="sync-conflict-dialog">
      <CardHeader><CardTitle>Sync conflict</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">{explain(block)} Review or export the local copy before using the server version.</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" disabled={busy} onClick={() => void run("exporting", () => download(sessionId))}>Export local copy</Button>
          <Button disabled={busy} onClick={resolve}>{state.type === "resolving" ? "Loading…" : "Use server version"}</Button>
        </div>
        {state.type === "failed" && <p role="alert" className="text-sm text-destructive">{state.message}</p>}
      </CardContent>
    </Card>
  );
}
