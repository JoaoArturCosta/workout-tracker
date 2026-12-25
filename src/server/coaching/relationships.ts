import { and, eq, isNull } from "drizzle-orm";
import { DateTime, Effect } from "effect";

import { CONSENT_VERSION, type AcceptInvite } from "@/lib/coaching";
import { coachingConsents, coachingRelationships, coachProfiles } from "@/lib/db/schema";
import { Tx } from "@/server/effect/db";
import { DomainError, type ConstraintViolation } from "@/server/effect/errors";
import type { Coach, LeavingUser, LockedSubject } from "./access";
import { hashInviteToken, isExpired, makeInvite } from "./invite-token";
import { findInvite, findInviteProblem, type ListedClient } from "./queries";

// Every change of a relationship. Each one locks the row first, so two of them
// follow each other and the second sees what the first did.

export class CoachingError extends DomainError("CoachingError", {
  RELATIONSHIP_NOT_FOUND: "NOT_FOUND",
  INVITE_NOT_VALID: "NOT_FOUND",
  INVITE_EXPIRED: "PRECONDITION_FAILED",
  INVITE_STATE_CHANGED: "CONFLICT",
  INVITE_CHANGED: "CONFLICT",
  CHECKIN_DAY_FIXED: "CONFLICT",
  HAS_COACH: "CONFLICT",
  OWN_INVITE: "CONFLICT",
  INVITE_FOR_ANOTHER_ACCOUNT: "CONFLICT",
  FORMER_CLIENT: "CONFLICT",
  TARGETS_WEEK_PASSED: "CONFLICT",
  CHECKIN_DAY_NOT_OPEN: "CONFLICT",
  CHECKIN_WEEK_NOT_OPEN: "CONFLICT",
  CHECKIN_WEEK_INCOMPLETE: "CONFLICT",
  WEEK_REVIEWED: "CONFLICT",
  WEEK_NOT_THEIRS: "CONFLICT",
  WEEK_NOT_ENDED: "CONFLICT",
  WEEK_CHANGED: "CONFLICT",
  REVIEW_CHANGED: "CONFLICT",
}) {}

export const refuse = (code: CoachingError["code"]) =>
  Effect.fail(new CoachingError({ code, message: code }));

const ok = { ok: true as const };
type Row = typeof coachingRelationships.$inferSelect;

/** The coach's own row, if it is in this state. */
const lockOwn = (coach: Coach, relationshipId: string, status: Row["status"]) =>
  Effect.gen(function* () {
    const tx = yield* Tx;
    const [row] = yield* tx.run((q) =>
      q
        .select()
        .from(coachingRelationships)
        .where(
          and(
            eq(coachingRelationships.id, relationshipId),
            eq(coachingRelationships.coachId, coach.id)
          )
        )
        .for("update")
    );
    if (!row) return yield* refuse("RELATIONSHIP_NOT_FOUND");
    if (row.status !== status) return yield* refuse("INVITE_STATE_CHANGED");
    return row;
  });

/** Changes a row that this transaction has locked. */
const change = (
  relationshipId: string,
  values: Partial<typeof coachingRelationships.$inferInsert>
) =>
  Effect.flatMap(Tx, (tx) =>
    tx.run((q) =>
      q
        .update(coachingRelationships)
        .set(values)
        .where(eq(coachingRelationships.id, relationshipId))
    )
  );

const newLink = Effect.map(DateTime.nowAsDate, makeInvite);

interface InviteTerms {
  label: string;
  startDate: string;
  checkinWeekday: number;
}

export const createInvite = (
  coach: Coach,
  { label, startDate, checkinWeekday }: InviteTerms
) =>
  Effect.gen(function* () {
    const tx = yield* Tx;
    const { token, tokenHash, expiresAt } = yield* newLink;
    const [{ relationshipId }] = yield* tx.run((q) =>
      q
        .insert(coachingRelationships)
        .values({
          coachId: coach.id,
          clientLabel: label,
          startDate,
          checkinWeekday,
          inviteTokenHash: tokenHash,
          inviteExpiresAt: expiresAt,
        })
        .returning({ relationshipId: coachingRelationships.id })
    );
    return { relationshipId, token, inviteExpiresAt: expiresAt };
  });

export const updateInvite = (
  coach: Coach,
  {
    relationshipId,
    label,
    startDate,
    checkinWeekday,
  }: InviteTerms & { relationshipId: string }
) =>
  Effect.gen(function* () {
    const row = yield* lockOwn(coach, relationshipId, "Invited");
    // A former client has check-ins on this day.
    if (row.clientId && row.checkinWeekday !== checkinWeekday) {
      return yield* refuse("CHECKIN_DAY_FIXED");
    }
    yield* change(relationshipId, { clientLabel: label, startDate, checkinWeekday });
    return {
      relationshipId,
      clientId: null,
      status: row.status,
      label,
      startDate,
      checkinWeekday,
      inviteExpiresAt: row.inviteExpiresAt,
      name: null,
      email: null,
      nextPaymentDate: null,
    } satisfies ListedClient;
  });

/** A new link. The old one stops working. */
export const renewInvite = (coach: Coach, relationshipId: string) =>
  Effect.gen(function* () {
    yield* lockOwn(coach, relationshipId, "Invited");
    const { token, tokenHash, expiresAt } = yield* newLink;
    yield* change(relationshipId, {
      inviteTokenHash: tokenHash,
      inviteExpiresAt: expiresAt,
    });
    return { relationshipId, token, inviteExpiresAt: expiresAt };
  });

export const cancelInvite = (coach: Coach, relationshipId: string) =>
  Effect.gen(function* () {
    const tx = yield* Tx;
    const { clientId } = yield* lockOwn(coach, relationshipId, "Invited");
    if (clientId) {
      yield* change(relationshipId, {
        status: "Ended",
        inviteTokenHash: null,
        inviteExpiresAt: null,
      });
    } else {
      // Nobody accepted it, so it holds no data of a client.
      yield* tx.run((q) =>
        q
          .delete(coachingRelationships)
          .where(eq(coachingRelationships.id, relationshipId))
      );
    }
    return ok;
  });

/** Invites a former client again. They keep their row, their day and its data. */
export const reinvite = (
  coach: Coach,
  { relationshipId, startDate }: { relationshipId: string; startDate: string }
) =>
  Effect.gen(function* () {
    yield* lockOwn(coach, relationshipId, "Ended");
    const { token, tokenHash, expiresAt } = yield* newLink;
    yield* change(relationshipId, {
      status: "Invited",
      startDate,
      inviteTokenHash: tokenHash,
      inviteExpiresAt: expiresAt,
      // They have to agree again. `coaching_consents` keeps what they agreed to.
      consentVersion: null,
      consentedAt: null,
      acceptedAt: null,
      endedBy: null,
    });
    return { relationshipId, token, inviteExpiresAt: expiresAt };
  });

/** The invite of a link that works now. */
export const openInvite = <A extends { expiresAt: Date | null }>(invite: A | null) =>
  Effect.gen(function* () {
    if (!invite?.expiresAt) return yield* refuse("INVITE_NOT_VALID");
    const now = yield* DateTime.nowAsDate;
    if (isExpired(invite.expiresAt, now)) return yield* refuse("INVITE_EXPIRED");
    return invite;
  });

/** Another transaction can get there between the check and the write. */
const REFUSED_BY: Record<string, CoachingError["code"]> = {
  uq_coaching_relationships_active_client: "HAS_COACH",
  uq_coaching_relationships_pair: "FORMER_CLIENT",
};

export const acceptInvite = (userId: string, seen: AcceptInvite) =>
  Effect.gen(function* () {
    const tx = yield* Tx;
    const tokenHash = hashInviteToken(seen.token);
    if (!tokenHash) return yield* refuse("INVITE_NOT_VALID");
    yield* tx.run((q) =>
      q
        .select({ id: coachingRelationships.id })
        .from(coachingRelationships)
        .where(eq(coachingRelationships.inviteTokenHash, tokenHash))
        .for("update")
    );
    const invite = yield* Effect.flatMap(
      tx.run((q) => findInvite(q, tokenHash)),
      openInvite
    );
    const problem = yield* tx.run((q) => findInviteProblem(q, invite, userId));
    if (problem) return yield* refuse(problem);
    // The consent is for what the page showed.
    if (
      seen.consentVersion !== CONSENT_VERSION ||
      seen.startDate !== invite.startDate ||
      seen.checkinWeekday !== invite.checkinWeekday
    ) {
      return yield* refuse("INVITE_CHANGED");
    }
    const now = yield* DateTime.nowAsDate;
    yield* change(invite.id, {
      status: "Active",
      clientId: userId,
      inviteTokenHash: null,
      inviteExpiresAt: null,
      timeZone: seen.timeZone,
      consentVersion: CONSENT_VERSION,
      consentedAt: now,
      acceptedAt: now,
      endedAt: null,
    });
    yield* tx.run((q) =>
      q.insert(coachingConsents).values({
        relationshipId: invite.id,
        consentVersion: CONSENT_VERSION,
        locale: seen.locale,
        coachName: invite.coachName,
        startDate: invite.startDate,
        checkinWeekday: invite.checkinWeekday,
        timeZone: seen.timeZone,
        consentedAt: now,
      })
    );
    return { coachName: invite.coachName };
  }).pipe(
    Effect.catchTag(
      "ConstraintViolation",
      (error): Effect.Effect<never, CoachingError | ConstraintViolation> => {
        const code = REFUSED_BY[error.constraint];
        return code ? refuse(code) : Effect.fail(error);
      }
    )
  );

/** Ends an Active row that this transaction has locked, and closes its consent. */
const end = (relationshipId: string, endedBy: string) =>
  Effect.gen(function* () {
    const tx = yield* Tx;
    const endedAt = yield* DateTime.nowAsDate;
    yield* change(relationshipId, { status: "Ended", endedAt, endedBy });
    yield* tx.run((q) =>
      q
        .update(coachingConsents)
        .set({ endedAt, endedBy })
        .where(
          and(
            eq(coachingConsents.relationshipId, relationshipId),
            isNull(coachingConsents.endedAt)
          )
        )
    );
    return ok;
  });

export const endAsCoach = ({ actor }: LockedSubject) =>
  end(actor.relationshipId, actor.coachId);

export const endAsClient = (userId: string, relationshipId: string) =>
  Effect.gen(function* () {
    const tx = yield* Tx;
    const [row] = yield* tx.run((q) =>
      q
        .select({ id: coachingRelationships.id })
        .from(coachingRelationships)
        .where(
          and(
            eq(coachingRelationships.id, relationshipId),
            eq(coachingRelationships.clientId, userId),
            eq(coachingRelationships.status, "Active")
          )
        )
        .for("update")
    );
    if (!row) return yield* refuse("RELATIONSHIP_NOT_FOUND");
    return yield* end(row.id, userId);
  });

/**
 * What only a coach has: invites that nobody accepted, and their profile. A row with a
 * client would keep the profile, and so the account, because its key is `restrict`.
 */
export const removeCoach = ({ userId }: LeavingUser) =>
  Effect.gen(function* () {
    const tx = yield* Tx;
    yield* tx.run((q) =>
      q
        .delete(coachingRelationships)
        .where(
          and(
            eq(coachingRelationships.coachId, userId),
            isNull(coachingRelationships.clientId)
          )
        )
    );
    yield* tx.run((q) => q.delete(coachProfiles).where(eq(coachProfiles.userId, userId)));
  });
