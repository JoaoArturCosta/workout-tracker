import { and, eq, sql } from "drizzle-orm";
import { Effect } from "effect";
import { z } from "zod";

import type { Database } from "@/lib/db";
import { coachingRelationships, coachProfiles } from "@/lib/db/schema";
import { Tx } from "@/server/effect/db";
import { DomainError } from "@/server/effect/errors";

// The only module that decides whether a coach may act on a client. Its classes
// have a private field and only their types are exported, so nobody else can make
// one: a function that takes a `Subject` can only be called after the check. They
// are frozen, so a checked one cannot be pointed at someone else.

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
  constructor(readonly id: string) {
    Object.freeze(this);
  }
}

interface CoachActor {
  readonly kind: "coach";
  readonly coachId: string;
  /** Rows that belong to a relationship are filtered on this. */
  readonly relationshipId: string;
}

interface ActiveRelationship {
  relationshipId: string;
  since: string;
  timeZone: string;
  checkinWeekday: number;
}

/** Whose data it is, and who is acting. Good for reads in the same request. */
class Subject {
  private declare readonly checked: true;
  /**
   * The athlete's first local date that the actor may read. For a timestamp use
   * `sinceInstant`.
   */
  readonly since: string;
  /** Where the athlete was when they accepted. It never follows a device. */
  readonly timeZone: string;
  /** ISO weekday on which a Coaching week starts. */
  readonly checkinWeekday: number;
  readonly actor: CoachActor;
  constructor(readonly athleteId: string, coach: Coach, row: ActiveRelationship) {
    this.since = row.since;
    this.timeZone = row.timeZone;
    this.checkinWeekday = row.checkinWeekday;
    this.actor = Object.freeze({
      kind: "coach",
      coachId: coach.id,
      relationshipId: row.relationshipId,
    });
    Object.freeze(this);
  }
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
        // The state check of the table: an Active row has one.
        timeZone: sql<string>`${coachingRelationships.timeZone}`,
        checkinWeekday: coachingRelationships.checkinWeekday,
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
  return row ? new Subject(athleteId, coach, row) : null;
};

/**
 * Refuses a write that returns its `Subject`, also in a list or as a property,
 * because the lock ends with the transaction. The compiler prints the sentence.
 */
export type NoSubject<A> = [
  Extract<A | (A extends object ? A[keyof A] : never), Subject>,
] extends [never]
  ? unknown
  : "Do not return the Subject: its lock ends with the transaction";

/**
 * Every coach write goes through here. It locks the relationship first, so it
 * cannot end before the write is committed.
 */
export const writeAsCoach = <A, E, R>(
  coach: Coach,
  clientId: UncheckedClientId,
  write: (subject: LockedSubject) => Effect.Effect<A, E, R> & NoSubject<A>
) =>
  Effect.gen(function* () {
    const tx = yield* Tx;
    const [subject] = yield* tx.run(async (q) => {
      const { athleteId, query } = selectActive(q, coach, clientId);
      const rows = await query.for("update");
      return rows.map((row) => new LockedSubject(athleteId, coach, row));
    });
    if (!subject) return yield* refuseAccess("CLIENT_NOT_FOUND");
    return yield* write(subject);
  });
