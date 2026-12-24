import { and, eq } from "drizzle-orm";
import { Effect } from "effect";
import { z } from "zod";

import type { Database } from "@/lib/db";
import { coachingRelationships, coachProfiles } from "@/lib/db/schema";
import { Tx } from "@/server/effect/db";
import { DomainError } from "@/server/effect/errors";

// The only module that decides whether a coach may act on a client. Its classes
// have a private field and only their types are exported, so nobody else can make
// one: a function that takes a `Subject` can only be called after the check.

type ReadDatabase = Pick<Database, "select">;

export class AccessError extends DomainError("AccessError", {
  NOT_A_COACH: "FORBIDDEN",
  CLIENT_NOT_FOUND: "NOT_FOUND",
}) {}

export const refuseAccess = (code: AccessError["code"]) =>
  Effect.fail(new AccessError({ code, message: code }));

let open: (clientId: UncheckedClientId) => string;

class UncheckedClientId {
  readonly #id: string;
  constructor(id: string) {
    this.#id = id;
  }
  static {
    open = (clientId) => clientId.#id;
  }
}

/**
 * The input of every procedure that names a client. The id stays sealed until
 * `findSubject` or `writeAsCoach` has checked it, so it cannot go into a query.
 */
export const clientIdInput = z
  .string()
  .uuid()
  .transform((id) => new UncheckedClientId(id));

class Coach {
  private declare readonly checked: true;
  constructor(readonly id: string) {}
}

interface CoachActor {
  readonly kind: "coach";
  readonly coachId: string;
  /** Rows that belong to a relationship are filtered on this. */
  readonly relationshipId: string;
}

/** Whose data it is, and who is acting. Good for reads in the same request. */
class Subject {
  private declare readonly checked: true;
  constructor(
    readonly athleteId: string,
    /** The athlete's first local date that the actor may read. */
    readonly since: string,
    readonly actor: CoachActor
  ) {}
}

/** A `Subject` whose relationship stays Active until the transaction ends. */
class LockedSubject extends Subject {
  private declare readonly locked: true;
}

export type { Coach, LockedSubject, Subject, UncheckedClientId };

export const findCoach = async (
  db: ReadDatabase,
  userId: string
): Promise<Coach | null> => {
  const [profile] = await db
    .select({ id: coachProfiles.userId })
    .from(coachProfiles)
    .where(eq(coachProfiles.userId, userId));
  return profile ? new Coach(profile.id) : null;
};

const selectActive = (db: ReadDatabase, coach: Coach, clientId: UncheckedClientId) => {
  const athleteId = open(clientId);
  return {
    athleteId,
    query: db
      .select({
        relationshipId: coachingRelationships.id,
        since: coachingRelationships.startDate,
      })
      .from(coachingRelationships)
      .where(
        and(
          eq(coachingRelationships.coachId, coach.id),
          eq(coachingRelationships.clientId, athleteId),
          eq(coachingRelationships.status, "Active")
        )
      ),
  };
};

/**
 * Null for everyone who is not the coach's Active client. Check again in every
 * request, and never keep the answer: the relationship can end at any time.
 */
export const findSubject = async (
  db: ReadDatabase,
  coach: Coach,
  clientId: UncheckedClientId
): Promise<Subject | null> => {
  const { athleteId, query } = selectActive(db, coach, clientId);
  const [row] = await query;
  return row
    ? new Subject(athleteId, row.since, {
        kind: "coach",
        coachId: coach.id,
        relationshipId: row.relationshipId,
      })
    : null;
};

/**
 * Every coach write goes through here. It locks the relationship first, so it
 * cannot end before the write is committed. Do not let `write` return the
 * `LockedSubject`: the lock ends with the transaction.
 */
export const writeAsCoach = <A, E, R>(
  coach: Coach,
  clientId: UncheckedClientId,
  write: (subject: LockedSubject) => Effect.Effect<A, E, R>
) =>
  Effect.gen(function* () {
    const tx = yield* Tx;
    const [subject] = yield* tx.run(async (q) => {
      const { athleteId, query } = selectActive(q, coach, clientId);
      const rows = await query.for("update");
      return rows.map(
        (row) =>
          new LockedSubject(athleteId, row.since, {
            kind: "coach",
            coachId: coach.id,
            relationshipId: row.relationshipId,
          })
      );
    });
    if (!subject) return yield* refuseAccess("CLIENT_NOT_FOUND");
    return yield* write(subject);
  });
