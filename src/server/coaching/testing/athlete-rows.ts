import {
  accounts,
  bodyWeightLogs,
  dailyCheckins,
  deliveryEvents,
  exercises,
  operationReceipts,
  pushSubscriptions,
  readinessAttempts,
  restPeriods,
  sessionExercises,
  sessions,
  sessionSets,
  templateExercises,
  workoutDevices,
  workoutSessions,
  workoutTemplates,
} from "@/lib/db/schema";
import { addDays, weekStartOf } from "@/lib/coaching/weeks";
import type { Database } from "@/lib/db";
import { sinceInstant } from "@/server/coaching/since";

const localDate = (time: number) => new Date(time).toISOString().slice(0, 10);

/**
 * The last Friday that is two weeks ago or more, so that dates on both sides of it are
 * in the past. Nobody has their Check-in day on it, so whatever day the tests run on,
 * the week of the start has days before it.
 */
export const START_DATE = addDays(weekStartOf(localDate(Date.now()), 5), -14);
const HALF_HOUR = 1_800_000;
/** The version of every template here, which a change of one has to name. */
export const TEMPLATE_UPDATED_AT = new Date("2026-01-01T00:00:00.000Z");

/**
 * Who may receive a value. `shared`: also the coach, while the relationship is
 * Active. `beforeStart` and `private`: only its owner. `secret`: nobody.
 * `library`: everyone reads custom exercises today, also signed out.
 */
export type Visibility = "shared" | "beforeStart" | "private" | "secret" | "library";

export interface Marker {
  visibility: Visibility;
  /** An answer that contains one of these contains the row. */
  values: string[];
}

/** The ids of one athlete's rows, as a request would name them. */
export interface AthleteIds {
  templateId: string;
  /** Written in their Active relationship, or in the last one they had. */
  coachedTemplateId: string;
  /** Written by a former coach, for the one person who had two. */
  formerTemplateId: string;
  templateExerciseId: string;
  exerciseId: string;
  sessionId: string;
  sessionSetId: string;
  deviceId: string;
  subscriptionId: string;
  attemptId: string;
}

/**
 * One athlete's rows in every table that holds athlete data, with a value in each
 * that no other row has. `id` makes ids that belong to this athlete. The workouts
 * lie half an hour either side of midnight in `timeZone`, where the start date
 * begins. One athlete has no `earlyDays`: a week without a check-in, where a query
 * that forgets whose days it reads finds those of the others. `firstDay` is how long
 * after the start the first day is that the coach may read.
 */
export function athleteRows(
  userId: string,
  {
    owner,
    index,
    id,
    timeZone,
    coachRelationshipId,
    formerRelationshipId,
    earlyDays,
    firstDay,
  }: {
    owner: string;
    index: number;
    id: (n: number) => string;
    timeZone: string;
    coachRelationshipId: string | null;
    formerRelationshipId: string | null;
    earlyDays: boolean;
    firstDay: number;
  }
) {
  const start = sinceInstant({ since: START_DATE, timeZone }).getTime();
  const markers: Marker[] = [];
  const mark = (visibility: Visibility, ...values: (string | number)[]) => {
    markers.push({ visibility, values: values.map(String) });
  };
  const text = (what: string) => `${owner}-${what}`;

  const ids: AthleteIds = {
    exerciseId: id(1),
    templateId: id(2),
    coachedTemplateId: id(30),
    formerTemplateId: id(32),
    templateExerciseId: id(3),
    deviceId: id(4),
    subscriptionId: id(6),
    attemptId: id(7),
    sessionId: id(20),
    sessionSetId: id(22),
  };
  const device = id(5);
  mark("library", ids.exerciseId, text("exercise"));
  mark("shared", ids.templateId, text("template"));
  mark("shared", ids.templateExerciseId);
  const written = [
    {
      id: ids.coachedTemplateId,
      exercise: id(31),
      name: text("coached"),
      coachRelationshipId,
    },
    {
      id: ids.formerTemplateId,
      exercise: id(33),
      name: text("former"),
      coachRelationshipId: formerRelationshipId,
    },
  ];
  for (const row of written) {
    mark("shared", row.id, row.name);
    mark("shared", row.exercise);
  }
  // After the start date, so only its status keeps it from the coach.
  const discarded = { session: id(40), exercise: id(41), name: text("discarded") };
  mark("private", discarded.session, discarded.name);
  mark("private", discarded.exercise, `${discarded.name}-exercise`);
  // The device id is the browser's own name for itself, so it is no marker.
  mark("private", device, text("device"));
  mark("private", ids.subscriptionId);
  mark("secret", text("endpoint"), text("p256dh"), text("auth"));
  mark("private", ids.attemptId);
  mark("private", id(8), text("delivery"));
  mark("secret", id(9), text("access-token"));
  mark("secret", text("session-token"));

  const workouts = [
    { base: 10, offset: -HALF_HOUR, visibility: "beforeStart" as const },
    { base: 20, offset: HALF_HOUR, visibility: "shared" as const },
  ].map(({ base, offset, visibility }) => {
    const row = {
      visibility,
      at: new Date(start + offset),
      session: id(base),
      exercise: id(base + 1),
      set: id(base + 2),
      receipt: id(base + 3),
      rest: id(base + 4),
      weightLog: id(base + 5),
      name: text(`workout-${visibility}`),
      load: 500 + index + (base === 10 ? 0.111 : 0.222),
      weight: (200 + index + (base === 10 ? 0.11 : 0.22)).toFixed(2),
    };
    mark(visibility, row.session, row.name);
    mark(visibility, row.exercise, `${row.name}-exercise`);
    mark(visibility, row.set, row.load);
    mark(visibility, row.weightLog, row.weight);
    mark("private", row.receipt, `${row.name}-receipt`);
    mark("private", row.rest, `${row.name}-rest`);
    return row;
  });

  const days = [
    // In the Coaching week before the one of the start, then in that week.
    { n: 60, offset: -7, visibility: "beforeStart" as const },
    { n: 61, offset: -1, visibility: "beforeStart" as const },
    { n: 62, offset: firstDay, visibility: "shared" as const },
  ]
    .filter(({ visibility }) => earlyDays || visibility === "shared")
    .map(({ n, offset, visibility }) => {
      const row = {
        id: id(n),
        localDate: addDays(START_DATE, offset),
        steps: 50_000 + 10 * index + n,
        // Never ends in a zero, which JSON would drop and leave part of another.
        weightKg: Number(`${60 + index}.${n + 11}`),
        // The coach must not learn from an answer that a hidden day was saved later.
        updatedAt: new Date(`2026-12-0${visibility === "shared" ? 2 : 3}T10:00:00Z`),
      };
      // The steps as JSON has them, because the bare digits could be part of a time. A
      // weight cannot: no second is 60 or more.
      mark(visibility, row.id, `":${row.steps}`, row.weightKg);
      return row;
    });

  const insert = async (db: Database) => {
    const target = { mode: "Reps", repsMin: 5, repsMax: 8 } as const;
    await db.insert(accounts).values({
      id: id(9),
      userId,
      type: "oidc",
      provider: "google",
      providerAccountId: userId,
      access_token: text("access-token"),
    });
    await db
      .insert(sessions)
      .values({ sessionToken: text("session-token"), userId, expires: new Date() });
    await db.insert(exercises).values({
      id: ids.exerciseId,
      userId,
      name: text("exercise"),
      muscleGroup: "back",
      isCustom: true,
    });
    await db
      .insert(workoutTemplates)
      .values({
        id: ids.templateId,
        userId,
        name: text("template"),
        dayNumber: 1,
        updatedAt: TEMPLATE_UPDATED_AT,
      });
    await db.insert(templateExercises).values({
      id: ids.templateExerciseId,
      templateId: ids.templateId,
      exerciseId: ids.exerciseId,
      orderIndex: 0,
      sets: 1,
      ...target,
    });
    await db.insert(workoutTemplates).values(
      written.map((row, index) => ({
        id: row.id,
        userId,
        name: row.name,
        dayNumber: 3 + index,
        coachRelationshipId: row.coachRelationshipId,
        updatedAt: TEMPLATE_UPDATED_AT,
      }))
    );
    await db.insert(templateExercises).values(
      written.map((row) => ({
        id: row.exercise,
        templateId: row.id,
        exerciseId: ids.exerciseId,
        orderIndex: 0,
        sets: 1,
        ...target,
      }))
    );
    await db
      .insert(workoutDevices)
      .values({ id: device, userId, deviceId: ids.deviceId, label: text("device") });
    await db.insert(pushSubscriptions).values({
      id: ids.subscriptionId,
      deviceId: device,
      endpoint: text("endpoint"),
      p256dh: text("p256dh"),
      auth: text("auth"),
    });
    await db.insert(readinessAttempts).values({
      id: ids.attemptId,
      deviceId: device,
      subscriptionId: ids.subscriptionId,
      expiresAt: new Date(),
    });
    await db.insert(deliveryEvents).values({
      id: id(8),
      readinessAttemptId: ids.attemptId,
      eventType: "PushRejected",
      detail: { text: text("delivery") },
    });
    await db.insert(workoutSessions).values(
      workouts.map((row) => ({
        id: row.session,
        userId,
        templateId: ids.templateId,
        status: "Completed" as const,
        completed: true,
        templateName: row.name,
        startTime: row.at,
        endTime: row.at,
      }))
    );
    const later = new Date(start + 2 * HALF_HOUR);
    await db.insert(workoutSessions).values({
      id: discarded.session,
      userId,
      templateId: ids.templateId,
      status: "Discarded",
      templateName: discarded.name,
      startTime: later,
      endTime: later,
    });
    await db.insert(sessionExercises).values({
      id: discarded.exercise,
      sessionId: discarded.session,
      exerciseId: ids.exerciseId,
      exerciseName: `${discarded.name}-exercise`,
      orderIndex: 0,
      ...target,
    });
    await db.insert(sessionExercises).values(
      workouts.map((row) => ({
        id: row.exercise,
        sessionId: row.session,
        exerciseId: ids.exerciseId,
        exerciseName: `${row.name}-exercise`,
        orderIndex: 0,
        ...target,
      }))
    );
    await db.insert(sessionSets).values(
      workouts.map((row) => ({
        id: row.set,
        sessionExerciseId: row.exercise,
        setNumber: 1,
        status: "Completed" as const,
        completed: true,
        weight: "0",
        reps: 5,
        actualReps: 5,
        externalLoadKg: row.load,
        completedAt: row.at,
      }))
    );
    await db.insert(operationReceipts).values(
      workouts.map((row) => ({
        operationId: row.receipt,
        sessionId: row.session,
        controllerEpoch: 1,
        expectedRevision: 0,
        commandType: "End",
        result: { text: `${row.name}-receipt` },
      }))
    );
    await db.insert(restPeriods).values(
      workouts.map((row) => ({
        id: row.rest,
        sessionId: row.session,
        status: "Fired" as const,
        dueAt: row.at,
        controllerEpoch: 1,
        nextExerciseName: `${row.name}-rest`,
      }))
    );
    await db.insert(bodyWeightLogs).values(
      workouts.map((row) => ({
        id: row.weightLog,
        userId,
        weight: row.weight,
        loggedAt: row.at,
      }))
    );
    await db.insert(dailyCheckins).values(
      days.map((row) => ({
        ...row,
        userId,
        caloriesKcal: 2000,
        proteinG: 120,
        carbsG: 200,
        fatG: 60,
        sleepHours: 7.5,
        cardioMinutes: 30,
      }))
    );
  };

  return { ids, markers, insert, deliveryEventId: id(8) };
}
