"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { CloudOff } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { useAccount } from "@/hooks/use-account";
import { useCommandSender } from "@/hooks/use-command-sender";
import { listUnsyncedWorkouts } from "@/lib/offline-workouts/store";
import { drainOutbox } from "@/lib/offline-workouts/sync";
import { api } from "@/lib/trpc";

/**
 * Sends changes left on this device by earlier workouts, and links to any
 * workout that still has some. Without it, a workout ended offline and never
 * opened again would keep them forever.
 */
export function UnsyncedWorkouts() {
  const utils = api.useUtils();
  const send = useCommandSender();
  const { userId, known } = useAccount();
  const [workouts, setWorkouts] = useState<
    Array<{ sessionId: string; name: string }>
  >([]);

  useEffect(() => {
    if (!known) return;
    let cancelled = false;
    const sync = async () => {
      const queued = await listUnsyncedWorkouts(userId);
      if (queued.length === 0) {
        if (!cancelled) setWorkouts([]);
        return;
      }
      const results = await Promise.all(
        queued.map(({ sessionId }) => drainOutbox(sessionId, send, userId))
      );
      if (results.some(({ acknowledged }) => acknowledged > 0)) {
        void utils.session.getCurrent.invalidate();
        void utils.session.getHistory.invalidate();
      }
      // Signed in, yet refused as if not: work from an older version, which
      // did not store its account, that belongs to another one.
      const hidden = new Set(
        queued
          .filter((_, i) => userId && results[i].outcome === "signed-out")
          .map(({ sessionId }) => sessionId)
      );
      const left = await listUnsyncedWorkouts(userId);
      if (!cancelled) {
        setWorkouts(left.filter(({ sessionId }) => !hidden.has(sessionId)));
      }
    };
    // Without local storage there is nothing to send or show.
    const run = () => void sync().catch(() => undefined);
    run();
    window.addEventListener("online", run);
    return () => {
      cancelled = true;
      window.removeEventListener("online", run);
    };
  }, [known, send, userId, utils]);

  if (workouts.length === 0) return null;
  return (
    <Card className="border-destructive" data-testid="unsynced-workouts">
      <CardContent className="space-y-3 p-4">
        <p className="flex items-center gap-2 font-semibold">
          <CloudOff className="h-4 w-4" aria-hidden="true" />
          Changes not synced
        </p>
        {workouts.map(({ sessionId, name }) => (
          <div key={sessionId} className="flex items-center justify-between gap-3">
            <span className="text-sm text-muted-foreground">{name}</span>
            <Button size="sm" variant="outline" asChild>
              <Link href={`/sessions/${sessionId}`}>Open</Link>
            </Button>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}
