import { z } from "zod";
import { and, eq } from "drizzle-orm";

import type { Database } from "@/lib/db";
import { restPeriods } from "@/lib/db/schema";
import { findCurrentSet } from "@/lib/workouts/current-set";
import { isEnded, restAfterCommand } from "@/lib/workouts/state-machine";
import type {
  WorkoutCommandHooks,
  WorkoutCommandTransaction,
} from "@/server/workouts/command-service";
import type {
  ControllerHooks,
} from "@/server/workouts/controller-service";
import {
  createAlertRuntime,
  isAlertEnvironmentConfigured,
} from "./runtime";

const publishEffectSchema = z
  .object({
    restId: z.string().uuid(),
    token: z.string().uuid(),
    dueAt: z.string().datetime(),
  })
  .strict();

export type AlertWorkoutTransaction = WorkoutCommandTransaction;

interface RestHookDependencies {
  publish(input: {
    restId: string;
    token: string;
    dueAt: Date;
  }): Promise<{ messageId: string }>;
  recordMessageId(
    restId: string,
    token: string,
    messageId: string
  ): Promise<void>;
}

/**
 * Rest periods are workout state, so they are always stored. Without
 * dependencies no background alert is published and rest is foreground-only.
 */
export function createRestAlertCommandHooks(
  dependencies?: RestHookDependencies
): WorkoutCommandHooks {
  const hooks: WorkoutCommandHooks = {
    async afterTransition(tx, context) {
      const rule = restAfterCommand(context.before, context.command);
      if (rule === "keep") return undefined;

      await tx.cancelScheduledRest(context.after.id, context.now);
      if (
        rule === "cancel" ||
        isEnded(context.after.status) ||
        !("sessionSetId" in context.command)
      ) {
        return undefined;
      }
      const currentSet = findCurrentSet(context.after.sets);
      if (!currentSet) {
        return undefined;
      }
      const rest = await tx.scheduleRest({
        sessionId: context.after.id,
        completedSetId: context.command.sessionSetId,
        currentSetId: currentSet.id,
        controllerEpoch: context.after.controllerEpoch,
        startedAt: context.occurredAt,
        now: context.now,
      });
      return rest
        ? {
            restId: rest.restId,
            token: rest.token,
            dueAt: rest.dueAt.toISOString(),
          }
        : undefined;
    },
  };
  if (!dependencies) return hooks;

  return {
    ...hooks,
    async afterCommit(unsafeEffect) {
      const effect = publishEffectSchema.parse(unsafeEffect);
      const published = await dependencies.publish({
        restId: effect.restId,
        token: effect.token,
        dueAt: new Date(effect.dueAt),
      });
      await dependencies.recordMessageId(
        effect.restId,
        effect.token,
        published.messageId
      );
    },
  };
}

export function createDatabaseRestAlertCommandHooks(
  db: Database
): WorkoutCommandHooks {
  if (!isAlertEnvironmentConfigured()) return createRestAlertCommandHooks();

  const runtime = createAlertRuntime();
  return createRestAlertCommandHooks({
    publish: runtime.restPublisher.publish,
    async recordMessageId(restId, token, messageId) {
      await db
        .update(restPeriods)
        .set({ qstashMessageId: messageId, updatedAt: new Date() })
        .where(
          and(
            eq(restPeriods.id, restId),
            eq(restPeriods.token, token)
          )
        );
    },
  });
}

export const restAlertControllerHooks: ControllerHooks = {
  async invalidateRest(tx, sessionId, now) {
    await tx.cancelScheduledRest(sessionId, now);
  },
};
