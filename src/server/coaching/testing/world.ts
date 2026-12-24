import { randomUUID } from "node:crypto";

import { inArray } from "drizzle-orm";

import type { Database } from "@/lib/db";
import { coachingRelationships, coachProfiles, users } from "@/lib/db/schema";

/** Everyone the access tests need. `client` has a history with three coaches. */
const PEOPLE = [
  "solo",
  "client",
  "sibling",
  "otherClient",
  "formerClient",
  "returningClient",
  "coachActive",
  "coachNone",
  "coachInvited",
  "coachEnded",
  "coachOther",
] as const;
export type Person = (typeof PEOPLE)[number];

export const COACHES = [
  "coachActive",
  "coachNone",
  "coachInvited",
  "coachEnded",
  "coachOther",
] as const satisfies readonly Person[];

export type Status = "Invited" | "Active" | "Ended";
export interface Relationship {
  coach: Person;
  client: Person | null;
  status: Status;
}

/** `Invited` with a client is a former client who is invited again. */
export const RELATIONSHIPS = {
  active: { coach: "coachActive", client: "client", status: "Active" },
  sibling: { coach: "coachActive", client: "sibling", status: "Active" },
  open: { coach: "coachActive", client: null, status: "Invited" },
  returning: { coach: "coachActive", client: "returningClient", status: "Invited" },
  former: { coach: "coachActive", client: "formerClient", status: "Ended" },
  invitedOpen: { coach: "coachInvited", client: null, status: "Invited" },
  invited: { coach: "coachInvited", client: "client", status: "Invited" },
  ended: { coach: "coachEnded", client: "client", status: "Ended" },
  other: { coach: "coachOther", client: "otherClient", status: "Active" },
} as const satisfies Record<string, Relationship>;
export type RelationshipName = keyof typeof RELATIONSHIPS;

export const START_DATE = "2027-01-04";

/**
 * Rows for one test file. `block` is eight hex digits that no other file uses:
 * the files run at the same time on one database.
 */
export function createWorld(db: Database, block: string) {
  const id = (n: number) => `${block}-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const person = Object.fromEntries(
    PEOPLE.map((name, index) => [name, id(index + 1)])
  ) as Record<Person, string>;
  const names = Object.keys(RELATIONSHIPS) as RelationshipName[];
  const relationship = Object.fromEntries(
    names.map((name, index) => [name, id(index + 101)])
  ) as Record<RelationshipName, string>;

  const clean = async () => {
    const everyone = Object.values(person);
    await db
      .delete(coachingRelationships)
      .where(inArray(coachingRelationships.coachId, everyone));
    await db.delete(coachProfiles).where(inArray(coachProfiles.userId, everyone));
    await db.delete(users).where(inArray(users.id, everyone));
  };

  const seed = async () => {
    await clean();
    await db.insert(users).values(
      PEOPLE.map((name) => ({
        id: person[name],
        name: `${name} name`,
        email: `${name}@${block}.invalid`,
      }))
    );
    await db.insert(coachProfiles).values(
      COACHES.map((name) => ({ userId: person[name], displayName: `${name} display` }))
    );
    const past = new Date("2026-12-01T10:00:00Z");
    await db.insert(coachingRelationships).values(
      names.map((name) => {
        const { coach, client, status }: Relationship = RELATIONSHIPS[name];
        const invited = status === "Invited";
        return {
          id: relationship[name],
          coachId: person[coach],
          clientId: client && person[client],
          status,
          clientLabel: `${name} label`,
          startDate: START_DATE,
          checkinWeekday: 1,
          inviteTokenHash: invited ? `${block}-${name}` : null,
          inviteExpiresAt: invited ? new Date(Date.now() + 86_400_000) : null,
          consentVersion: invited ? null : "2027-01",
          consentedAt: invited ? null : past,
          acceptedAt: invited ? null : past,
          endedAt: status === "Ended" || (invited && client) ? past : null,
        };
      })
    );
  };

  return { person, relationship, unknown: randomUUID(), clean, seed };
}

export type World = ReturnType<typeof createWorld>;
