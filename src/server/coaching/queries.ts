import { and, asc, eq } from "drizzle-orm";

import type { Database } from "@/lib/db";
import { coachingRelationships, users } from "@/lib/db/schema";
import type { Coach, Subject } from "./access";

type ReadDatabase = Pick<Database, "select">;

/**
 * The coach's own list. The account is joined on Active rows only, so an
 * invited or former client shows as the coach's own label and nothing else.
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
    })
    .from(coachingRelationships)
    .leftJoin(
      users,
      and(
        eq(users.id, coachingRelationships.clientId),
        eq(coachingRelationships.status, "Active")
      )
    )
    .where(eq(coachingRelationships.coachId, coach.id))
    .orderBy(asc(coachingRelationships.clientLabel), asc(coachingRelationships.id));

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
