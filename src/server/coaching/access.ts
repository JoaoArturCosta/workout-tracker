import { and, asc, eq, or, sql } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import { Effect } from "effect";
import { z } from "zod";

import type { Database } from "@/lib/db";
import { coachingRelationships, coachProfiles, users } from "@/lib/db/schema";
import type { Session } from "@/server/auth/session-cookie";
import { Tx } from "@/server/effect/db";
import { DatabaseFailure, DomainError } from "@/server/effect/errors";

// The only module that decides whether a coach may act on a client, in which
// relationship a client acts, and whether someone's relationships let them leave. Its classes have a private field and only their types
// are exported, so nobody else can make one: a function that takes a `Subject` can
// only be called after the check. They are frozen, so a checked one cannot be
// pointed at someone else.

type ReadDatabase = Pick<Database, "select">;

export class AccessError extends DomainError("AccessError", {
  NOT_A_COACH: "FORBIDDEN",
  CLIENT_NOT_FOUND: "NOT_FOUND",
  WRITE_BUSY: "SERVICE_UNAVAILABLE",
  COACH_HAS_CLIENTS: "CONFLICT",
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

let openSignedIn: (self: SignedInUserId) => string;

class SignedInUserId {
  readonly #id: string;
  constructor(id: string) {
    this.#id = id;
  }
  static {
    openSignedIn = (self) => self.#id;
  }
}

/**
 * Who is signed in, sealed, so an id from an input cannot stand in for it. Only
 * `protectedProcedure` calls this, and hands it on as `ctx.self`. ESLint refuses
 * the import elsewhere.
 */
export const signedInUserId = (session: Session) => new SignedInUserId(session.user.id);

/** The rows of the person who is signed in. For what they read with or without a coach. */
export const isOwn = (userId: PgColumn, self: SignedInUserId) =>
  eq(userId, openSignedIn(self));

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

/** The client's own side of their Active relationship. Good for reads. */
class Membership {
  private declare readonly membership: true;
  /** Rows that belong to a relationship are filtered on this. */
  readonly relationshipId: string;
  readonly coachId: string;
  /** The client's first local date that the coach may read. */
  readonly since: string;
  readonly timeZone: string;
  readonly checkinWeekday: number;
  constructor(readonly athleteId: string, row: ActiveRelationship & { coachId: string }) {
    this.relationshipId = row.relationshipId;
    this.coachId = row.coachId;
    this.since = row.since;
    this.timeZone = row.timeZone;
    this.checkinWeekday = row.checkinWeekday;
    Object.freeze(this);
  }
}

/**
 * One relationship in which the person who is signed in is or was the client, whatever
 * became of it. Good only for what its coach published to them.
 */
class Received {
  private declare readonly received: true;
  readonly relationshipId: string;
  readonly isActive: boolean;
  readonly since: string;
  readonly timeZone: string;
  readonly checkinWeekday: number;
  constructor(row: ActiveRelationship, isActive: boolean) {
    this.relationshipId = row.relationshipId;
    this.isActive = isActive;
    this.since = row.since;
    this.timeZone = row.timeZone;
    this.checkinWeekday = row.checkinWeekday;
    Object.freeze(this);
  }
}

/** A `Membership` that stays Active until the transaction ends. */
class LockedMembership extends Membership {
  private declare readonly lockedMembership: true;
}

/** Someone who writes their own data, with a coach or without. */
class LockedAthlete {
  private declare readonly lockedAthlete: true;
  constructor(
    readonly athleteId: string,
    /** Null: they had no Active coach when their relationships were locked. */
    readonly membership: LockedMembership | null
  ) {
    Object.freeze(this);
  }
}

/**
 * Someone whose account may be deleted: they never had a client, and get none and lose
 * no coach until the transaction ends.
 */
class LeavingUser {
  private declare readonly leaving: true;
  constructor(readonly userId: string) {
    Object.freeze(this);
  }
}

export type {
  Coach,
  LeavingUser,
  LockedAthlete,
  LockedMembership,
  LockedSubject,
  Membership,
  Received,
  SignedInUserId,
  Subject,
  UncheckedClientId,
};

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

const relationshipColumns = {
  relationshipId: coachingRelationships.id,
  since: coachingRelationships.startDate,
  // The state check of the table: an Active row has one.
  timeZone: sql<string>`${coachingRelationships.timeZone}`,
  checkinWeekday: coachingRelationships.checkinWeekday,
};

const selectActive = (db: ReadDatabase, coach: Coach, clientId: UncheckedClientId) => {
  const athleteId = open(clientId);
  return {
    athleteId,
    query: db
      .select(relationshipColumns)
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

/** As a person sorts. The order of the database is not the same on every machine. */
const byName = new Intl.Collator("pt").compare;

/**
 * Every Active client of this coach, each with their own terms, in the order of the
 * names it gives. For a read of all of them at once. As with `findSubject`, check again
 * in every request.
 */
export const listSubjects = async (db: ReadDatabase, coach: Coach) => {
  const rows = await db
    .select({
      ...relationshipColumns,
      athleteId: users.id,
      name: users.name,
      label: coachingRelationships.clientLabel,
      // The state check of the table: an Active row has one.
      acceptedAt: coachingRelationships.acceptedAt,
    })
    .from(coachingRelationships)
    .innerJoin(users, eq(users.id, coachingRelationships.clientId))
    .where(
      and(
        eq(coachingRelationships.coachId, coach.id),
        eq(coachingRelationships.status, "Active")
      )
    )
    .orderBy(asc(coachingRelationships.id));
  return rows
    .map(({ athleteId, name, label, acceptedAt, ...row }) => ({
      subject: new Subject(athleteId, coach, row),
      name: name ?? label,
      acceptedAt: acceptedAt!,
    }))
    .sort((a, b) => byName(a.name, b.name));
};

/**
 * Refuses a write that returns what it was given, also in a list or as a property,
 * because the lock ends with the transaction. The compiler prints the sentence.
 */
export type NoSubject<A> = [
  Extract<
    A | (A extends object ? A[keyof A] : never),
    Subject | Membership | LockedAthlete | LeavingUser
  >,
] extends [never]
  ? unknown
  : "Do not return who is locked: the lock ends with the transaction";

const TIMEOUTS = new Set<string | null>([
  "55P03", // lock_timeout
  "57014", // statement_timeout
]);

/**
 * Gives up on a coaching write that waits too long, and saves nothing of it. The
 * live database logs a statement of 10 seconds with its values, which are health data.
 */
const withinLimits = <A, E, R>(write: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const tx = yield* Tx;
    yield* tx.run((q) =>
      q.execute(sql`set local lock_timeout = '5s'; set local statement_timeout = '8s'`)
    );
    return yield* write;
  }).pipe(
    Effect.catchIf(
      (error) => error instanceof DatabaseFailure && TIMEOUTS.has(error.sqlState),
      () => refuseAccess("WRITE_BUSY")
    )
  );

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
  }).pipe(withinLimits);

/** Every relationship of theirs. The order keeps two locks from waiting in a circle. */
const selectOwn = (db: ReadDatabase, userId: string) =>
  db
    .select({
      ...relationshipColumns,
      coachId: coachingRelationships.coachId,
      status: coachingRelationships.status,
    })
    .from(coachingRelationships)
    .where(eq(coachingRelationships.clientId, userId))
    .orderBy(asc(coachingRelationships.id));

/**
 * The Active relationship of the person who is signed in, or null. Check again in
 * every request, as with `findSubject`.
 */
export const findMembership = async (
  db: ReadDatabase,
  self: SignedInUserId
): Promise<Membership | null> => {
  const userId = openSignedIn(self);
  const own = (await selectOwn(db, userId)).find(({ status }) => status === "Active");
  return own ? new Membership(userId, own) : null;
};

/**
 * One for each coach that the person who is signed in has or had. An open invite names
 * no client, so it is not among them.
 */
export const findReceived = async (db: ReadDatabase, self: SignedInUserId) =>
  (await selectOwn(db, openSignedIn(self))).map(
    (row) => new Received(row, row.status === "Active")
  );

/**
 * Every write of a client whose rule depends on their coach goes through here. It
 * locks all their relationships first, so an Active one cannot end, and one they
 * are invited to again cannot become Active, before the write is committed.
 *
 * What it does not stop:
 * - `membership` is null for someone who had no Active relationship when this
 *   looked. If they never had a coach, nothing is locked at all.
 * - A first invite names no client yet, so accepting one does not wait for this
 *   write. Do not take null as "nobody can become their coach meanwhile".
 * - A `LockedMembership` does not stop the write from using the id of another
 *   relationship. The access matrix finds that.
 */
export const writeAsClient = <A, E, R>(
  self: SignedInUserId,
  write: (athlete: LockedAthlete) => Effect.Effect<A, E, R> & NoSubject<A>
) =>
  Effect.gen(function* () {
    const tx = yield* Tx;
    const userId = openSignedIn(self);
    const rows = yield* tx.run((q) => selectOwn(q, userId).for("update"));
    const own = rows.find(({ status }) => status === "Active");
    return yield* write(
      new LockedAthlete(userId, own ? new LockedMembership(userId, own) : null)
    );
  }).pipe(withinLimits);

/**
 * The deletion of an account goes through here. It locks every relationship of theirs,
 * as a client and as a coach, in the order of `writeAsClient`. Every write of a coach
 * about them has then ended, or waits and finds nothing.
 *
 * It refuses a coach who has a client or ever had one, whatever the status is now: those
 * rows are health data of the client.
 */
export const writeAsLeaving = <A, E, R>(
  self: SignedInUserId,
  write: (leaving: LeavingUser) => Effect.Effect<A, E, R> & NoSubject<A>
) =>
  Effect.gen(function* () {
    const tx = yield* Tx;
    const userId = openSignedIn(self);
    // A new invite names this row. So it is there for the next query, or it waits.
    yield* tx.run((q) =>
      q
        .select({ userId: coachProfiles.userId })
        .from(coachProfiles)
        .where(eq(coachProfiles.userId, userId))
        .for("update")
    );
    const rows = yield* tx.run((q) =>
      q
        .select({
          coachId: coachingRelationships.coachId,
          clientId: coachingRelationships.clientId,
        })
        .from(coachingRelationships)
        .where(
          or(
            eq(coachingRelationships.clientId, userId),
            eq(coachingRelationships.coachId, userId)
          )
        )
        .orderBy(asc(coachingRelationships.id))
        .for("update")
    );
    if (rows.some(({ coachId, clientId }) => coachId === userId && clientId !== null)) {
      return yield* refuseAccess("COACH_HAS_CLIENTS");
    }
    return yield* write(new LeavingUser(userId));
  }).pipe(withinLimits);
