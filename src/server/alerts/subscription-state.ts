import { and, eq, isNotNull, isNull } from "drizzle-orm";

import { pushSubscriptions } from "@/lib/db/schema";

/**
 * A push subscription is active until revoked, and ready once it is also
 * installed and has shown a test alert. Alerts go only to ready ones.
 */
export const isActive = () => isNull(pushSubscriptions.revokedAt);

export const isReady = () =>
  and(
    isActive(),
    eq(pushSubscriptions.installed, true),
    isNotNull(pushSubscriptions.readinessPassedAt)
  );

/** `isReady` for an active row that was already read. */
export const isRowReady = (row: {
  installed: boolean;
  readinessPassedAt: Date | null;
}): boolean => row.installed && row.readinessPassedAt !== null;

/** The update that revokes. Using it again must pass the test again. */
export const revocation = (now: Date) => ({
  revokedAt: now,
  readinessPassedAt: null,
  updatedAt: now,
});
