import {
  createInnerTRPCContext,
  type TRPCContext,
} from "@/server/api/trpc";
import type { Database } from "@/lib/db";
// eslint-disable-next-line no-restricted-syntax -- For tests that call no procedure.
import { signedInUserId } from "@/server/coaching/access";
import type { Session } from "@/server/auth/session-cookie";

export function createTestSession(userId = "test-user"): Session {
  return {
    user: {
      id: userId,
      name: "Test User",
      email: `${userId}@example.test`,
      image: null,
    },
    expires: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
  };
}

/** The `ctx.self` of this person, for a test that calls no procedure. */
export const signedInAs = (userId: string) => signedInUserId(createTestSession(userId));

export function createTestContext(opts: {
  db: Database;
  userId?: string;
  session?: Session | null;
}): TRPCContext {
  return createInnerTRPCContext({
    db: opts.db,
    session: opts.session ?? createTestSession(opts.userId),
  });
}

export function createUnauthenticatedTestContext(db: Database): TRPCContext {
  return createInnerTRPCContext({ db, session: null });
}
