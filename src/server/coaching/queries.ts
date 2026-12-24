import { and, asc, eq, ne } from "drizzle-orm";

import { CONSENT_VERSION } from "@/lib/coaching";
import type { Database } from "@/lib/db";
import {
  coachingRelationships,
  coachNotes,
  coachProfiles,
  users,
} from "@/lib/db/schema";
import type { Coach, Subject } from "./access";
import type { InviteProblem } from "./outputs";

type ReadDatabase = Pick<Database, "select">;

/**
 * The coach's own rows. The account and the notes are joined on Active rows only, so
 * an invited or former client shows as the coach's own label and nothing else.
 */
export const listClients = (db: ReadDatabase, coach: Coach) =>
  db
    .select({
      relationshipId: coachingRelationships.id,
      clientId: users.id,
      status: coachingRelationships.status,
      label: coachingRelationships.clientLabel,
      startDate: coachingRelationships.startDate,
      checkinWeekday: coachingRelationships.checkinWeekday,
      inviteExpiresAt: coachingRelationships.inviteExpiresAt,
      name: users.name,
      email: users.email,
      nextPaymentDate: coachNotes.nextPaymentDate,
    })
    .from(coachingRelationships)
    .leftJoin(
      users,
      and(
        eq(users.id, coachingRelationships.clientId),
        eq(coachingRelationships.status, "Active")
      )
    )
    .leftJoin(
      coachNotes,
      and(
        eq(coachNotes.relationshipId, coachingRelationships.id),
        eq(coachingRelationships.status, "Active")
      )
    )
    .where(eq(coachingRelationships.coachId, coach.id))
    .orderBy(asc(coachingRelationships.clientLabel), asc(coachingRelationships.id));
export type ListedClient = Awaited<ReturnType<typeof listClients>>[number];

export const getClient = async (db: ReadDatabase, subject: Subject) => {
  const [client] = await db
    .select({
      name: users.name,
      email: users.email,
      startDate: coachingRelationships.startDate,
      checkinWeekday: coachingRelationships.checkinWeekday,
    })
    .from(coachingRelationships)
    .innerJoin(users, eq(users.id, subject.athleteId))
    .where(eq(coachingRelationships.id, subject.actor.relationshipId));
  return client ?? null;
};

/** What the signed-in person is: a coach, a client, both or neither. */
export const getStatus = async (db: ReadDatabase, userId: string) => {
  const [coach] = await db
    .select({ displayName: coachProfiles.displayName })
    .from(coachProfiles)
    .where(eq(coachProfiles.userId, userId));
  const [relationship] = await db
    .select({
      relationshipId: coachingRelationships.id,
      coachName: coachProfiles.displayName,
      startDate: coachingRelationships.startDate,
      checkinWeekday: coachingRelationships.checkinWeekday,
    })
    .from(coachingRelationships)
    .innerJoin(coachProfiles, eq(coachProfiles.userId, coachingRelationships.coachId))
    .where(
      and(
        eq(coachingRelationships.clientId, userId),
        eq(coachingRelationships.status, "Active")
      )
    );
  return { coach: coach ?? null, relationship: relationship ?? null };
};

/** The invite of a link. It names people: send `describeInvite` to a visitor. */
export const findInvite = async (db: ReadDatabase, tokenHash: string) => {
  const [invite] = await db
    .select({
      id: coachingRelationships.id,
      coachId: coachingRelationships.coachId,
      clientId: coachingRelationships.clientId,
      coachName: coachProfiles.displayName,
      startDate: coachingRelationships.startDate,
      checkinWeekday: coachingRelationships.checkinWeekday,
      expiresAt: coachingRelationships.inviteExpiresAt,
    })
    .from(coachingRelationships)
    .innerJoin(coachProfiles, eq(coachProfiles.userId, coachingRelationships.coachId))
    .where(eq(coachingRelationships.inviteTokenHash, tokenHash));
  return invite ?? null;
};
export type Invite = NonNullable<Awaited<ReturnType<typeof findInvite>>>;

/** Why this person cannot accept the invite, or null. */
export const findInviteProblem = async (
  db: ReadDatabase,
  { id, coachId, clientId }: Invite,
  userId: string
): Promise<InviteProblem | null> => {
  if (coachId === userId) return "OWN_INVITE";
  if (clientId && clientId !== userId) return "INVITE_FOR_ANOTHER_ACCOUNT";
  const others = await db
    .select({
      coachId: coachingRelationships.coachId,
      status: coachingRelationships.status,
    })
    .from(coachingRelationships)
    .where(
      and(eq(coachingRelationships.clientId, userId), ne(coachingRelationships.id, id))
    );
  if (others.some(({ status }) => status === "Active")) return "HAS_COACH";
  // They share a row already. The coach invites them again from there.
  if (others.some((other) => other.coachId === coachId)) return "FORMER_CLIENT";
  return null;
};

/** What the page of a link shows. Signed out, `viewer` is null. */
export const describeInvite = async (
  db: ReadDatabase,
  invite: Invite,
  userId: string | null
) => ({
  coachName: invite.coachName,
  startDate: invite.startDate,
  checkinWeekday: invite.checkinWeekday,
  consentVersion: CONSENT_VERSION,
  viewer: userId
    ? {
        problem: await findInviteProblem(db, invite, userId),
        /** This person was this coach's client before. */
        returning: invite.clientId === userId,
      }
    : null,
});
