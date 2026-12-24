// What the compiler must refuse. `npm run typecheck` checks this file: an
// `@ts-expect-error` with nothing to refuse is itself an error. Nothing runs it.

import { eq } from "drizzle-orm";
import { Effect } from "effect";
import type { z } from "zod";

import type { Database } from "@/lib/db";
import { users, workoutSessions } from "@/lib/db/schema";
import { coachClientProcedure, coachProcedure } from "@/server/api/trpc";
import { Db, Tx } from "@/server/effect/db";
import { listTemplates } from "@/server/templates/queries";
import {
  findSubject,
  writeAsCoach,
  type clientIdInput,
  type Coach,
  type LockedSubject,
  type Subject,
  type UncheckedClientId,
} from "./access";
import type { Full } from "./testing/harness";

declare const db: Database;
declare const coach: Coach;
declare const subject: Subject;
declare const clientId: z.output<typeof clientIdInput>;

declare const read: (subject: Subject) => void;
declare const write: (subject: LockedSubject) => Effect.Effect<void, never, Tx>;

const fields = {
  athleteId: "a",
  since: "2027-01-04",
  timeZone: "Europe/Lisbon",
  checkinWeekday: 1,
  actor: { kind: "coach", coachId: "c", relationshipId: "r" },
} as const;

export const accepted = [
  () => read(subject),
  () => findSubject(db, coach, clientId),
  () => Db.use((db) => db.transaction(writeAsCoach(coach, clientId, write))),
  // A write may also read, as any `Subject` can.
  () => writeAsCoach(coach, clientId, (locked) => Effect.sync(() => read(locked))),
];

export const forged = [
  // @ts-expect-error The right fields do not make a `Subject`.
  () => read(fields),
  // @ts-expect-error Nor does a copy with another athlete.
  () => read({ ...subject, athleteId: "b" }),
  // @ts-expect-error Only the type is exported, so there is nothing to call.
  () => new Subject(fields.athleteId, coach, fields),
  // @ts-expect-error The same for the kind that allows a write.
  () => new LockedSubject(fields.athleteId, coach, fields),
  // @ts-expect-error The athlete of a `Subject` does not change.
  () => void (subject.athleteId = "b"),
];

export const confused = [
  // @ts-expect-error A read check does not allow a write.
  () => write(subject),
  // @ts-expect-error An id is not a coach.
  () => findSubject(db, "c", clientId),
  // @ts-expect-error Nor for a write.
  () => writeAsCoach("c", clientId, write),
  // @ts-expect-error A coach is not looked up by any object with an id.
  () => findSubject(db, { id: "c" }, clientId),
  // @ts-expect-error A plain string is not the sealed id of an input.
  () => findSubject(db, coach, "a"),
  // @ts-expect-error Nor for a write.
  () => writeAsCoach(coach, "a", write),
];

declare const run: <A, E>(effect: Effect.Effect<A, E, Db>) => void;
declare const captured: Db["Service"];
const selectAll = (q: Pick<Database, "select">) => q.select().from(workoutSessions);

export const outsideTheTransaction = [
  // @ts-expect-error The check needs the transaction of the write.
  () => run(writeAsCoach(coach, clientId, write)),
  () =>
    captured.transaction(
      // @ts-expect-error `Db` inside a write would miss its transaction.
      writeAsCoach(coach, clientId, () => Db.use((db) => db.run(selectAll)))
    ),
  () =>
    // @ts-expect-error Also through a `db` that is in scope.
    captured.transaction(writeAsCoach(coach, clientId, () => captured.run(selectAll))),
  // @ts-expect-error `Db.run` reads only.
  () => captured.run((q) => q.update(workoutSessions).set({ completed: true })),
];

declare const sometimes: boolean;
/** The lock is gone once the transaction has ended. */
export const lockTakenAlong = [
  // @ts-expect-error A write does not hand out its `Subject`.
  () => writeAsCoach(coach, clientId, (locked) => Effect.succeed(locked)),
  // @ts-expect-error Nor now and then.
  () => writeAsCoach(coach, clientId, (locked) => Effect.succeed(sometimes ? locked : null)),
  // @ts-expect-error Nor inside an object.
  () => writeAsCoach(coach, clientId, (locked) => Effect.succeed({ ok: true, locked })),
  // @ts-expect-error Nor in a list.
  () => writeAsCoach(coach, clientId, (locked) => Effect.succeed([locked])),
];

/** A coach's procedure has no database but the runtime's `Db`. */
export const rawDatabase = [
  // @ts-expect-error It cannot read past `Db.run`.
  () => coachProcedure.query(({ ctx }) => ctx.db.select().from(users)),
  // @ts-expect-error Nor write past `writeAsCoach`.
  () => coachProcedure.mutation(({ ctx }) => ctx.db.update(users).set({ name: "x" })),
  // @ts-expect-error The same with a client.
  () => coachClientProcedure.query(({ ctx }) => ctx.db.select().from(users)),
];

/** The two ways past `Subject` that the review of this design found. */
export const readsWithoutASubject = [
  // @ts-expect-error A function that takes a bare user id refuses the sealed id.
  () => listTemplates(db, { userId: clientId, includeArchived: true }),
  // @ts-expect-error So does a query of its own.
  () => db.select().from(workoutSessions).where(eq(workoutSessions.userId, clientId)),
  // @ts-expect-error Nobody but access.ts can open it.
  () => clientId.id,
  // @ts-expect-error It is not a string either.
  (): string => clientId,
  // @ts-expect-error And nobody else can make one.
  (): UncheckedClientId => ({}),
];

type Example = { from?: string; sets: { reps?: number | null }[] };
/** A line of the access matrix that leaves something out does not compile. */
export const matrixInputs: Full<Example>[] = [
  { from: "2027-01-04", sets: [{ reps: null }] },
  // @ts-expect-error An optional field.
  { sets: [{ reps: 5 }] },
  // @ts-expect-error One inside a list.
  { from: "2027-01-04", sets: [{}] },
  // @ts-expect-error Or one that is there and undefined.
  { from: undefined, sets: [] },
];
