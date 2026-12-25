import { randomUUID } from "node:crypto";

import { inArray } from "drizzle-orm";

import { addDays, localDateIn, weekStartOf } from "@/lib/coaching/weeks";
import type { Database } from "@/lib/db";
import {
  clientProfiles,
  coachingConsents,
  coachingRelationships,
  coachNotes,
  coachProfiles,
  dailyTargets,
  deliveryEvents,
  exercises,
  users,
  workoutTemplates,
  weeklyCheckins,
  weeklyReviews,
} from "@/lib/db/schema";
import { hashInviteToken } from "@/server/coaching/invite-token";
import { removeUsers } from "@/test/remove-users";
import { athleteRows, START_DATE, type AthleteIds, type Marker } from "./athlete-rows";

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

/**
 * `Invited` with a client is a former client who is invited again. The client's
 * other coaches come first, so a query that forgets which one it asks for finds
 * the wrong row.
 */
export const RELATIONSHIPS = {
  ended: { coach: "coachEnded", client: "client", status: "Ended" },
  invited: { coach: "coachInvited", client: "client", status: "Invited" },
  active: { coach: "coachActive", client: "client", status: "Active" },
  sibling: { coach: "coachActive", client: "sibling", status: "Active" },
  open: { coach: "coachActive", client: null, status: "Invited" },
  returning: { coach: "coachActive", client: "returningClient", status: "Invited" },
  former: { coach: "coachActive", client: "formerClient", status: "Ended" },
  invitedOpen: { coach: "coachInvited", client: null, status: "Invited" },
  other: { coach: "coachOther", client: "otherClient", status: "Active" },
} as const satisfies Record<string, Relationship>;
export type RelationshipName = keyof typeof RELATIONSHIPS;

/** Differs between the relationships of one person. */
export const checkinWeekday = (name: RelationshipName) =>
  (Object.keys(RELATIONSHIPS).indexOf(name) % 7) + 1;

export { START_DATE };

// Neither has daylight saving, so each stays on its side of UTC all year.
const WEST = "America/Sao_Paulo";
const EAST = "Asia/Tokyo";
/** Where someone accepted their coach. */
export const timeZoneOf = (name: Person) => (name === "sibling" ? EAST : WEST);
/** Where the device is that they opened last. It must decide nothing. */
const deviceZoneOf = (name: Person) => (timeZoneOf(name) === WEST ? EAST : WEST);

export type OwnedMarker = Marker & {
  owner: Person;
  /** What it names, where the rule for others depends on that. */
  about?: "accountId" | "coachName" | RelationshipName;
  /** The relationship its row belongs to. The owner alone does not decide then. */
  of?: RelationshipName;
  /** Its owner keeps it, whatever becomes of the relationship. */
  published?: true;
};

/** When `sendLastWeek` says that the clients sent it. */
export const LAST_WEEK_SENT_AT = new Date("2026-12-02T10:00:00Z");

/** The first day of the current Coaching week in a relationship with a client. */
export const currentWeek = (name: RelationshipName) => {
  const { client }: Relationship = RELATIONSHIPS[name];
  if (!client) throw new Error(`${name} has no client`);
  return weekStartOf(localDateIn(timeZoneOf(client), new Date()), checkinWeekday(name));
};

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

  /** The consent of the period that is open, or of the last one. */
  const consent = Object.fromEntries(
    names
      .filter((name) => RELATIONSHIPS[name].client)
      .map((name) => [name, id(names.indexOf(name) + 201)])
  ) as Partial<Record<RelationshipName, string>>;

  /** The link of an invite. Shaped like a real one, so nothing refuses its form. */
  const token = (name: RelationshipName) => `${block}-${name}-`.padEnd(43, "x");
  const tokenHash = (name: RelationshipName) => hashInviteToken(token(name))!;
  /** The Active one, or else the last one. */
  const relationshipOf = (owner: Person) => {
    const own = names.filter((name) => RELATIONSHIPS[name].client === owner);
    const name = own.find((name) => RELATIONSHIPS[name].status === "Active") ?? own.at(-1);
    return name ? relationship[name] : null;
  };
  const athletes = PEOPLE.map((owner, index) => ({
    owner,
    ...athleteRows(person[owner], {
      owner: `${block}-${owner}`,
      index,
      id: (n) => id(1000 * (index + 1) + n),
      timeZone: timeZoneOf(owner),
      coachRelationshipId: relationshipOf(owner),
      formerRelationshipId: owner === "client" ? relationship.ended : null,
      earlyDays: owner !== "otherClient",
      // The coach sees no day in the first week of this one, only that it has some.
      firstDay: owner === "sibling" ? 7 : 0,
    }),
  }));
  const email = (name: Person) => `${name}@${block}.invalid`;
  const text = (name: string, what: string) => `${block}-${name}-${what}`;

  const withClient = names.filter((name) => RELATIONSHIPS[name].client);
  /** 0 is the row in force now, 1 the one of next week. */
  const targetId = (name: RelationshipName, n: 0 | 1) =>
    id(names.indexOf(name) + 301 + 100 * n);
  const steps = (name: RelationshipName, n: 0 | 1) => 70_000 + 100 * n + names.indexOf(name);
  /** The Active relationship of the same client, or else this one. */
  const activeBeside = (name: RelationshipName) => {
    const { client }: Relationship = RELATIONSHIPS[name];
    const isActive = (other: RelationshipName) =>
      RELATIONSHIPS[other].client === client && RELATIONSHIPS[other].status === "Active";
    return names.find(isActive) ?? name;
  };
  /**
   * 0 is the week of the start, 1 the one before it, from an earlier period. 2 is the
   * current one, which a request without a date is about. Only the client's other
   * relationships have it, so a query that forgets the relationship has no right row.
   */
  type Nth = 0 | 1 | 2;
  const weeklies = (name: RelationshipName): Nth[] =>
    name === activeBeside(name) ? [0, 1] : [0, 1, 2];
  const weeklyId = (name: RelationshipName, n: Nth) => id(names.indexOf(name) + 501 + 100 * n);
  const weeklyText = (name: RelationshipName, n: Nth) => text(name, `weekly${n}`);
  const lastWeeklyId = (name: RelationshipName) => id(names.indexOf(name) + 901);
  const weeklyStart = (name: RelationshipName, n: Nth) => {
    // A client's other relationships have the same weeks as the Active one, so a query
    // that forgets the relationship finds their rows.
    const active = activeBeside(name);
    if (n === 2) return currentWeek(active);
    return addDays(weekStartOf(START_DATE, checkinWeekday(active)), -7 * n);
  };
  /**
   * Reviews of the same weeks. 0 and 1 are published and have a newer draft. Of the
   * current week, the Active relationship has only a draft. The client's other coaches
   * published theirs, so a lock that forgets the relationship closes that week.
   */
  const NTHS: Nth[] = [0, 1, 2];
  const isPublished = (name: RelationshipName, n: Nth) =>
    n < 2 || name !== activeBeside(name);
  const reviewId = (name: RelationshipName, n: Nth) => id(names.indexOf(name) + 801 + 20 * n);
  const feedback = (name: RelationshipName, n: Nth) => text(name, `feedback${n}`);
  const draft = (name: RelationshipName, n: Nth) => text(name, `draft${n}`);
  const paymentDate = (name: RelationshipName) => `2031-01-${10 + names.indexOf(name)}`;
  const intakeTexts = (name: RelationshipName) => ({
    goal: text(name, "goal"),
    activityLevel: text(name, "activity"),
    allergies: text(name, "allergies"),
    dislikedFoods: text(name, "disliked"),
    foodRestrictions: text(name, "restrictions"),
    medication: text(name, "medication"),
  });

  const markers: OwnedMarker[] = [
    ...PEOPLE.flatMap((owner): OwnedMarker[] => [
      { owner, about: "accountId", visibility: "shared", values: [person[owner]] },
      { owner, visibility: "shared", values: [text(owner, "name"), email(owner)] },
    ]),
    ...athletes.flatMap(({ owner, markers }) =>
      markers.map((marker) => ({ owner, ...marker }))
    ),
    ...COACHES.map((owner) => ({
      owner,
      about: "coachName" as const,
      visibility: "private" as const,
      values: [text(owner, "display")],
    })),
    ...names.flatMap((name): OwnedMarker[] => {
      const { coach, status } = RELATIONSHIPS[name];
      return [
        { owner: coach, about: name, visibility: "private", values: [relationship[name]] },
        // The coach's own words, which the client never reads.
        { owner: coach, visibility: "private", values: [text(name, "label")] },
        ...(status === "Invited"
          ? [{ owner: coach, visibility: "secret" as const, values: [tokenHash(name)] }]
          : []),
      ];
    }),
    ...withClient.flatMap((of): OwnedMarker[] => {
      const { client, coach }: Relationship = RELATIONSHIPS[of];
      const targets = ([0, 1] as const).flatMap((n) => [
        targetId(of, n),
        // As JSON has it. The bare digits could also be part of a time.
        `":${steps(of, n)}`,
      ]);
      const notes = [text(of, "plan"), text(of, "notes"), paymentDate(of)];
      return [
        { owner: client!, of, visibility: "shared", values: Object.values(intakeTexts(of)) },
        { owner: client!, of, visibility: "shared", values: targets },
        ...weeklies(of).map((n) => ({
          owner: client!,
          of,
          visibility: n === 1 ? ("beforeStart" as const) : ("shared" as const),
          values: [weeklyId(of, n), weeklyText(of, n)],
        })),
        ...(RELATIONSHIPS[of].status === "Active"
          ? [
              {
                owner: client!,
                of,
                visibility: "shared" as const,
                values: [lastWeeklyId(of), text(of, "last-week")],
              },
            ]
          : []),
        // The client never reads these.
        { owner: coach, of, visibility: "private", values: notes },
        ...NTHS.flatMap((n): OwnedMarker[] => {
          const published = isPublished(of, n) ? [feedback(of, n)] : [];
          // After a later start, the coach does not read the review of an earlier week.
          if (n === 1) {
            return [
              { owner: client!, of, visibility: "secret", published: true, values: published },
              { owner: client!, of, visibility: "secret", values: [draft(of, n)] },
            ];
          }
          return [
            { owner: client!, of, visibility: "shared", published: true, values: published },
            { owner: coach, of, visibility: "private", values: [draft(of, n)] },
          ];
        }),
        // No answer names a review.
        { owner: coach, of, visibility: "secret", values: NTHS.map((n) => reviewId(of, n)) },
      ];
    }),
    // The coach has no use for this record, so no `coach.*` answer shows it.
    ...names.flatMap((name): OwnedMarker[] => {
      const { client }: Relationship = RELATIONSHIPS[name];
      const values = [consent[name]!, text(name, "consent")];
      return client ? [{ owner: client, visibility: "private", values }] : [];
    }),
  ];

  const clean = async () => {
    const everyone = Object.values(person);
    // Nothing deletes these with their athlete.
    await db.delete(deliveryEvents).where(
      inArray(
        deliveryEvents.id,
        athletes.map(({ deliveryEventId }) => deliveryEventId)
      )
    );
    // A template keeps the relationship it was written in.
    await db.delete(workoutTemplates).where(inArray(workoutTemplates.userId, everyone));
    await db
      .delete(coachingRelationships)
      .where(inArray(coachingRelationships.coachId, everyone));
    await db.delete(coachProfiles).where(inArray(coachProfiles.userId, everyone));
    await removeUsers(db, everyone);
    // Of an account that a test deleted, so they have no owner by now.
    await db.delete(exercises).where(
      inArray(
        exercises.id,
        athletes.map(({ ids }) => ids.exerciseId)
      )
    );
  };

  const seed = async () => {
    await clean();
    await db.insert(users).values(
      PEOPLE.map((name) => ({
        id: person[name],
        name: text(name, "name"),
        email: email(name),
        timeZone: deviceZoneOf(name),
      }))
    );
    await db.insert(coachProfiles).values(
      COACHES.map((name) => ({ userId: person[name], displayName: text(name, "display") }))
    );
    await insertRelationships();
  };
  // The same values every time, so that a reset leaves no difference.
  const past = new Date("2026-12-01T10:00:00Z");
  /** Of a row that a coach may not read. Their answer must not say that it is later. */
  const hiddenPast = new Date("2026-12-03T10:00:00Z");
  const inviteExpiresAt = new Date(Date.now() + 86_400_000);
  const insertRelationships = async () => {
    await db.insert(coachingRelationships).values(
      names.map((name) => {
        const { coach, client, status }: Relationship = RELATIONSHIPS[name];
        const invited = status === "Invited";
        return {
          id: relationship[name],
          coachId: person[coach],
          clientId: client && person[client],
          status,
          clientLabel: text(name, "label"),
          startDate: START_DATE,
          checkinWeekday: checkinWeekday(name),
          timeZone: client && timeZoneOf(client),
          inviteTokenHash: invited ? tokenHash(name) : null,
          inviteExpiresAt: invited ? inviteExpiresAt : null,
          createdAt: past,
          consentVersion: invited ? null : "2027-01",
          consentedAt: invited ? null : past,
          acceptedAt: invited ? null : past,
          endedAt: status === "Ended" || (invited && client) ? past : null,
        };
      })
    );
    await db.insert(coachingConsents).values(
      names
        .filter((name) => consent[name])
        .map((name) => ({
          id: consent[name],
          relationshipId: relationship[name],
          consentVersion: "2027-01",
          locale: "pt-PT",
          coachName: text(name, "consent"),
          startDate: START_DATE,
          checkinWeekday: checkinWeekday(name),
          timeZone: timeZoneOf(RELATIONSHIPS[name].client!),
          consentedAt: past,
          endedAt: RELATIONSHIPS[name].status === "Active" ? null : past,
        }))
    );
    await db.insert(clientProfiles).values(
      withClient.map((name) => ({
        relationshipId: relationship[name],
        birthYear: 1990,
        heightCm: 170.5,
        targetWeightKg: 70.25,
        targetDate: "2030-01-01",
        ...intakeTexts(name),
        updatedAt: past,
      }))
    );
    await db.insert(coachNotes).values(
      withClient.map((name) => ({
        relationshipId: relationship[name],
        planLabel: text(name, "plan"),
        nextPaymentDate: paymentDate(name),
        notes: text(name, "notes"),
        updatedAt: past,
      }))
    );
    await db.insert(dailyTargets).values(
      withClient.flatMap((name) =>
        ([0, 1] as const).map((n) => ({
          id: targetId(name, n),
          relationshipId: relationship[name],
          effectiveFrom: addDays(currentWeek(name), n === 0 ? -14 : 7),
          steps: steps(name, n),
          caloriesKcal: 2000,
          proteinG: 120,
          carbsG: 200,
          fatG: 60,
          sleepHours: 7.5,
          cardioMinutesWeek: 90,
          workoutsWeek: 4,
          waterL: 2.5,
          updatedAt: past,
        }))
      )
    );
    await db.insert(weeklyCheckins).values(
      withClient.flatMap((name) =>
        weeklies(name).map((n) => ({
          id: weeklyId(name, n),
          relationshipId: relationship[name],
          weekStart: weeklyStart(name, n),
          adherence: 8,
          hunger: 4,
          sleepQuality: 7,
          energy: 6,
          stress: 3,
          drive: 8,
          summary: weeklyText(name, n),
          updatedAt: n === 0 && RELATIONSHIPS[name].status === "Active" ? past : hiddenPast,
        }))
      )
    );
    await db.insert(weeklyReviews).values(
      withClient.flatMap((name) =>
        NTHS.map((n) => ({
          id: reviewId(name, n),
          relationshipId: relationship[name],
          weekStart: weeklyStart(name, n),
          draft: draft(name, n),
          ...(isPublished(name, n) && {
            feedback: feedback(name, n),
            reviewedAt: past,
            reviewedVersion: "1-invented",
          }),
          updatedAt: past,
        }))
      )
    );
  };
  /**
   * The last whole week, which a client can still correct, in every Active
   * relationship. Not part of `seed`: most tests are about a week that was not sent.
   */
  const sendLastWeek = () =>
    db.insert(weeklyCheckins).values(
      names
        .filter((name) => RELATIONSHIPS[name].status === "Active")
        .map((name) => ({
          id: lastWeeklyId(name),
          relationshipId: relationship[name],
          weekStart: addDays(currentWeek(name), -7),
          adherence: 8,
          hunger: 4,
          sleepQuality: 7,
          energy: 6,
          stress: 3,
          drive: 8,
          summary: text(name, "last-week"),
          updatedAt: LAST_WEEK_SENT_AT,
        }))
    );
  /** Every athlete's templates, workouts and the rest. */
  const seedAthletes = () =>
    Promise.all(athletes.map(({ insert }) => insert(db)));

  return {
    block,
    person,
    relationship,
    targetId,
    weeklyId,
    reviewId,
    paymentDate,
    token,
    unknown: randomUUID(),
    athleteIds: Object.fromEntries(
      athletes.map(({ owner, ids }) => [owner, ids])
    ) as Record<Person, AthleteIds>,
    markers,
    clean,
    seed,
    seedAthletes,
    sendLastWeek,
  };
}

export type World = ReturnType<typeof createWorld>;
