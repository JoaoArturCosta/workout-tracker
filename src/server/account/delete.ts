import { and, asc, eq, exists, inArray, not } from "drizzle-orm";
import { Effect } from "effect";

import {
  deletedAccounts,
  exercises,
  restPeriods,
  sessionExercises,
  templateExercises,
  users,
  verificationTokens,
  workoutSessions,
  workoutTemplates,
} from "@/lib/db/schema";
import {
  refuseAccess,
  writeAsLeaving,
  type LeavingUser,
  type SignedInUserId,
} from "@/server/coaching/access";
import { removeCoach } from "@/server/coaching/relationships";
import { Db, Tx } from "@/server/effect/db";
import { DatabaseFailure } from "@/server/effect/errors";

// Deletes an account and everything about that person. The keys of the database remove
// the rows (`tables.test.ts` checks that every key does). What is here are the locks, so
// that nobody else's save fails or outlives it, and what no key removes.

/**
 * Locks what other writes lock, in the order in which they do: the relationships come
 * first (`writeAsLeaving`), then templates, exercises, workouts and rests, each by id. A
 * push holds its rest while it sends. The user comes last, as every save holds that row
 * with its key.
 */
const lockRows = ({ userId }: LeavingUser) =>
  Effect.gen(function* () {
    const tx = yield* Tx;
    yield* tx.run((q) =>
      q
        .select({ id: workoutTemplates.id })
        .from(workoutTemplates)
        .where(eq(workoutTemplates.userId, userId))
        .orderBy(asc(workoutTemplates.id))
        .for("update")
    );
    yield* tx.run((q) =>
      q
        .select({ id: exercises.id })
        .from(exercises)
        .where(eq(exercises.userId, userId))
        .orderBy(asc(exercises.id))
        .for("update")
    );
    yield* tx.run((q) =>
      q
        .select({ id: workoutSessions.id })
        .from(workoutSessions)
        .where(eq(workoutSessions.userId, userId))
        .orderBy(asc(workoutSessions.id))
        .for("update")
    );
    yield* tx.run((q) =>
      q
        .select({ id: restPeriods.id })
        .from(restPeriods)
        .innerJoin(workoutSessions, eq(workoutSessions.id, restPeriods.sessionId))
        .where(eq(workoutSessions.userId, userId))
        .orderBy(asc(restPeriods.id))
        .for("update", { of: restPeriods })
    );
    const [user] = yield* tx.run((q) =>
      q.select({ email: users.email }).from(users).where(eq(users.id, userId)).for("update")
    );
    return user ?? null;
  });

/**
 * Deletes the exercises that nobody uses. The others stay, because the templates and the
 * history of other people name them. They are marked as custom, or without an owner they
 * would join the library.
 */
const leaveExercises = (ids: string[]) =>
  Effect.gen(function* () {
    if (ids.length === 0) return;
    const tx = yield* Tx;
    yield* tx.run((q) =>
      q.delete(exercises).where(
        and(
          inArray(exercises.id, ids),
          not(
            exists(
              q
                .select({ id: templateExercises.id })
                .from(templateExercises)
                .where(eq(templateExercises.exerciseId, exercises.id))
            )
          ),
          not(
            exists(
              q
                .select({ id: sessionExercises.id })
                .from(sessionExercises)
                .where(eq(sessionExercises.exerciseId, exercises.id))
            )
          )
        )
      )
    );
    yield* tx.run((q) =>
      q.update(exercises).set({ isCustom: true }).where(inArray(exercises.id, ids))
    );
  });

/** The id if this deleted the account, or null if it was deleted before. */
const removeAccount = (leaving: LeavingUser) =>
  Effect.gen(function* () {
    const tx = yield* Tx;
    const { userId } = leaving;
    const user = yield* lockRows(leaving);
    if (!user) {
      const [record] = yield* tx.run((q) =>
        q.select().from(deletedAccounts).where(eq(deletedAccounts.userId, userId))
      );
      // A record would tell a device to forget this account. Never make one up.
      if (!record) return yield* Effect.die(new Error("No such account"));
      return null;
    }
    // Read again under the lock of the user, because one may have been added meanwhile.
    const own = yield* tx.run((q) =>
      q.select({ id: exercises.id }).from(exercises).where(eq(exercises.userId, userId))
    );
    const { email } = user;
    if (email) {
      yield* tx.run((q) =>
        q.delete(verificationTokens).where(eq(verificationTokens.identifier, email))
      );
    }
    yield* removeCoach(leaving);
    yield* tx.run((q) => q.delete(users).where(eq(users.id, userId)));
    yield* leaveExercises(own.map(({ id }) => id));
    // After a restore the record can be there before the account goes again.
    yield* tx.run((q) =>
      q.insert(deletedAccounts).values({ userId }).onConflictDoNothing()
    );
    return userId;
  });

const isDeadlock = (error: unknown) =>
  error instanceof DatabaseFailure && error.sqlState === "40P01";

/** Deletes the account of the person who is signed in, and answers when it is gone. */
export const deleteAccount = (self: SignedInUserId) =>
  Effect.flatMap(Db, (db) => db.transaction(writeAsLeaving(self, removeAccount))).pipe(
    // A start of theirs can lock two templates in another order. It must fail as a whole
    // before it can run again, so the retry is out here.
    Effect.retry({ times: 3, while: isDeadlock }),
    Effect.catchIf(isDeadlock, () => refuseAccess("WRITE_BUSY")),
    Effect.tap((userId) =>
      Effect.sync(() => {
        // After a restore, this line and the record say who has to go again.
        if (userId) console.info("Account deleted", { userId });
      })
    ),
    Effect.as({ ok: true as const })
  );
