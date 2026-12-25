import { eq } from "drizzle-orm";
import { Cause, Effect, Exit } from "effect";

import { env } from "@/env.mjs";
import { deletedAccounts, users } from "@/lib/db/schema";
import { describeForLog } from "@/server/api/log-error";
import { Db } from "@/server/effect/db";
import { appRuntime } from "@/server/effect/runtime";

/**
 * What a session is worth, because its cookie outlives its account.
 *
 * - `deleted`: there is a deletion record. Only this lets a device remove data. The cookie
 *   stays, unused and not renewed, until the device has removed it all and signs out.
 * - `silenced`: the same while `DELETED_ACCOUNT_WIPE` is off. The device is not told, and
 *   the cookie stays, so that it learns it when the switch is on again.
 * - `gone`: nobody can be signed in to it. Either a script removed this coach, or there is
 *   no such account and nothing says why, as with a wrong database or a restored one. It
 *   signs out and removes nothing.
 * - `unknown`: the database did not answer in time, which says nothing about the account.
 */
export type SessionCheck = "valid" | "deleted" | "silenced" | "gone" | "unknown";

/** Reaches the browser with the 401 that a deleted account gets. */
export class AccountDeletedError extends Error {
  readonly code = "ACCOUNT_DELETED";
  constructor(readonly accountId: string) {
    super("This account was deleted");
  }
}

/** Every request of a signed-in person waits for this, and the app shows nothing until then. */
const LOOK_LIMIT = "2 seconds";

/** Postgres refuses to compare anything else with an id. */
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const look = (userId: string) =>
  Effect.gen(function* () {
    const db = yield* Db;
    const [user] = yield* db.run((q) =>
      q.select({ removedAt: users.removedAt }).from(users).where(eq(users.id, userId))
    );
    // Also if there is a record: then a backup brought the account back.
    if (user) return user.removedAt ? ("removed" as const) : ("valid" as const);
    // Only now, so that a problem with this table concerns nobody who has an account.
    const [record] = yield* db.run((q) =>
      q.select().from(deletedAccounts).where(eq(deletedAccounts.userId, userId))
    );
    return record ? ("deleted" as const) : ("gone" as const);
  });

export async function checkSession(userId: string): Promise<SessionCheck> {
  if (!UUID.test(userId)) return "gone";
  const exit = await appRuntime.runPromiseExit(
    look(userId).pipe(Effect.timeout(LOOK_LIMIT))
  );
  if (Exit.isFailure(exit)) {
    console.error("Session check failed", describeForLog(Cause.squash(exit.cause)));
    return "unknown";
  }
  if (exit.value === "removed") {
    console.error("Signed out a removed coach", { userId });
    return "gone";
  }
  if (exit.value === "gone") {
    console.error("Signed out an account that is gone and has no deletion record", { userId });
  }
  return exit.value === "deleted" && !env.DELETED_ACCOUNT_WIPE ? "silenced" : exit.value;
}
