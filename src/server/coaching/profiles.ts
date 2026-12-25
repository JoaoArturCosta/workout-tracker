import { asc, eq } from "drizzle-orm";
import { DateTime, Effect } from "effect";

import type { CoachNotesChanges, IntakeChanges, TargetValues } from "@/lib/coaching/profile";
import { nextTargets, targetsInForce } from "@/lib/coaching/targets";
import { addDays, localDateIn, weekStartOf } from "@/lib/coaching/weeks";
import type { Database } from "@/lib/db";
import { clientProfiles, coachNotes, dailyTargets } from "@/lib/db/schema";
import { Tx } from "@/server/effect/db";
import type { LockedAthlete, LockedSubject, Membership, Subject } from "./access";
import { anyOf } from "./any-of";
import { refuse } from "./relationships";

// The client profile, the coach's notes and the Daily targets of one relationship.
// A client can have rows with a former coach too, so every query filters on the
// relationship and never on the athlete.

type ReadDatabase = Pick<Database, "select">;
/** Either side of an Active relationship. */
export type Reader = Membership | Subject;

export const relationshipOf = (reader: Reader) =>
  "actor" in reader ? reader.actor.relationshipId : reader.relationshipId;

const selectTargets = (db: ReadDatabase, readers: Reader[]) =>
  db
    .select()
    .from(dailyTargets)
    .where(
      anyOf(readers.map((reader) => eq(dailyTargets.relationshipId, relationshipOf(reader))))
    )
    .orderBy(asc(dailyTargets.effectiveFrom));

/** All Daily targets of the relationship, the oldest first. */
export const listTargets = (db: ReadDatabase, reader: Reader) => selectTargets(db, [reader]);

/** Those of several clients. */
export const listAllTargets = (db: ReadDatabase, subjects: Subject[]) =>
  selectTargets(db, subjects);

/** The first days of this Coaching week and the next, where the client is. */
const weeksAt = (
  { timeZone, checkinWeekday }: Pick<Reader, "timeZone" | "checkinWeekday">,
  now: Date
) => {
  const current = weekStartOf(localDateIn(timeZone, now), checkinWeekday);
  return { current, next: addDays(current, 7) };
};

const readTargets = async (db: ReadDatabase, reader: Reader, now: Date) => {
  const rows = await listTargets(db, reader);
  const weeks = weeksAt(reader, now);
  const shown = (row: (typeof rows)[number] | null) =>
    row && {
      effectiveFrom: row.effectiveFrom,
      setOn: localDateIn(reader.timeZone, row.updatedAt),
      values: row,
    };
  return {
    weeks,
    current: shown(targetsInForce(rows, weeks.current)),
    next: shown(nextTargets(rows, weeks)),
  };
};

const findIntake = async (db: ReadDatabase, reader: Reader) => {
  const [intake] = await db
    .select()
    .from(clientProfiles)
    .where(eq(clientProfiles.relationshipId, relationshipOf(reader)));
  return intake ?? null;
};

/** What the client reads. Nothing here may depend on `coach_notes`. */
export const getOwnProfile = async (db: ReadDatabase, own: Membership, now: Date) => ({
  intake: await findIntake(db, own),
  targets: await readTargets(db, own, now),
});

export const getClientProfile = async (db: ReadDatabase, subject: Subject, now: Date) => {
  const [notes] = await db
    .select()
    .from(coachNotes)
    .where(eq(coachNotes.relationshipId, subject.actor.relationshipId));
  return {
    intake: await findIntake(db, subject),
    notes: notes ?? null,
    targets: await readTargets(db, subject, now),
  };
};

const ok = { ok: true as const };

/** Changes only the fields that were sent. */
export const saveIntake = ({ membership }: LockedAthlete, intake: IntakeChanges) =>
  Effect.gen(function* () {
    if (!membership) return yield* refuse("RELATIONSHIP_NOT_FOUND");
    const { relationshipId } = membership;
    const tx = yield* Tx;
    const changes = { ...intake, updatedAt: yield* DateTime.nowAsDate };
    yield* tx.run((q) =>
      q
        .insert(clientProfiles)
        .values({ relationshipId, ...changes })
        .onConflictDoUpdate({ target: clientProfiles.relationshipId, set: changes })
    );
    return ok;
  });

/** Changes only the fields that were sent. */
export const saveCoachNotes = (
  { actor: { relationshipId } }: LockedSubject,
  notes: CoachNotesChanges
) =>
  Effect.gen(function* () {
    const tx = yield* Tx;
    const changes = { ...notes, updatedAt: yield* DateTime.nowAsDate };
    yield* tx.run((q) =>
      q
        .insert(coachNotes)
        .values({ relationshipId, ...changes })
        .onConflictDoUpdate({ target: coachNotes.relationshipId, set: changes })
    );
    return ok;
  });

/**
 * Replaces the targets of this Coaching week or the next. An earlier week keeps the
 * ones it was judged by.
 */
export const setTargets = (
  subject: LockedSubject,
  { effectiveFrom, values }: { effectiveFrom: string; values: TargetValues }
) =>
  Effect.gen(function* () {
    const tx = yield* Tx;
    // After the lock: the week can change while this waits.
    const updatedAt = yield* DateTime.nowAsDate;
    const { current, next } = weeksAt(subject, updatedAt);
    if (effectiveFrom !== current && effectiveFrom !== next) {
      return yield* refuse("TARGETS_WEEK_PASSED");
    }
    const { relationshipId } = subject.actor;
    const changes = { ...values, updatedAt };
    yield* tx.run((q) =>
      q
        .insert(dailyTargets)
        .values({ relationshipId, effectiveFrom, ...changes })
        .onConflictDoUpdate({
          target: [dailyTargets.relationshipId, dailyTargets.effectiveFrom],
          set: changes,
        })
    );
    return ok;
  });
