"use client";

import { useMemo } from "react";

import type { CommandSender } from "@/lib/offline-workouts/sync";
import { api } from "@/lib/trpc";

/**
 * Sends queued commands with the plain client. A React Query mutation would
 * pause while offline and never report the failure.
 */
export function useCommandSender(): CommandSender {
  const { client } = api.useUtils();
  return useMemo<CommandSender>(
    () => async (envelope, signal) => {
      const { result } = await client.session.command.mutate(envelope, {
        signal,
        context: { skipBatch: true },
      });
      return { revision: result.revision };
    },
    [client]
  );
}
