import {
  pgTable,
  uuid,
  varchar,
  text,
  boolean,
  integer,
  smallint,
  decimal,
  date,
  timestamp,
  pgEnum,
  index,
  primaryKey,
  uniqueIndex,
  unique,
  foreignKey,
  check,
  jsonb,
} from "drizzle-orm/pg-core";
import { relations, sql } from "drizzle-orm";

import {
  CHECKIN_DATE_LIMIT,
  DAY_LIMITS,
  EFFECTIVE_FROM_LIMIT,
  INTAKE_LIMITS,
  NOTES_LIMITS,
  SCORE_LIMITS,
  TARGET_LIMITS,
  type Limit,
  type NumberLimit,
} from "../coaching/limits";

// Enums
export const muscleGroupEnum = pgEnum("muscle_group", [
  "chest",
  "back",
  "shoulders",
  "arms",
  "legs",
  "core",
]);

export const workoutStatusEnum = pgEnum("workout_status", [
  "Active",
  "Completed",
  "Partial",
  "Discarded",
]);
export const setStatusEnum = pgEnum("set_status", [
  "Pending",
  "Completed",
  "Skipped",
]);
export const workoutModeEnum = pgEnum("workout_mode", ["Reps", "Duration"]);
export const restStatusEnum = pgEnum("rest_status", [
  "Scheduled",
  "Fired",
  "Cancelled",
]);
export const readinessStatusEnum = pgEnum("readiness_status", [
  "Pending",
  "Passed",
  "Failed",
  "Expired",
]);
export const coachingStatusEnum = pgEnum("coaching_status", [
  "Invited",
  "Active",
  "Ended",
]);

// Database access is server-only, so every app table enables RLS without
// browser-facing policies.
// NextAuth tables
export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: varchar("name", { length: 255 }),
  email: varchar("email", { length: 255 }),
  emailVerified: timestamp("email_verified"),
  image: text("image"),
  createdAt: timestamp("created_at").defaultNow(),
  /** The chosen language. Null follows the device. */
  locale: varchar("locale", { length: 10 }),
  /** An IANA name, as the browser last reported it. */
  timeZone: varchar("time_zone", { length: 64 }),
  /**
   * When a script removed this coach (`scripts/remove-coach.ts`). The row is left for the
   * rows of their clients, and nobody can be signed in to it any more.
   */
  removedAt: timestamp("removed_at"),
});
users.enableRLS();

export const accounts = pgTable(
  "accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: varchar("type", { length: 255 }).notNull(),
    provider: varchar("provider", { length: 255 }).notNull(),
    providerAccountId: varchar("provider_account_id", { length: 255 }).notNull(),
    refresh_token: text("refresh_token"),
    access_token: text("access_token"),
    expires_at: integer("expires_at"),
    token_type: varchar("token_type", { length: 255 }),
    scope: varchar("scope", { length: 255 }),
    id_token: text("id_token"),
    session_state: varchar("session_state", { length: 255 }),
  },
  (table) => ({
    userIdIdx: index("idx_accounts_user_id").on(table.userId),
  })
);
accounts.enableRLS();

export const sessions = pgTable(
  "sessions",
  {
    sessionToken: varchar("session_token", { length: 255 }).primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expires: timestamp("expires").notNull(),
  },
  (table) => ({
    userIdIdx: index("idx_sessions_user_id").on(table.userId),
  })
);
sessions.enableRLS();

export const verificationTokens = pgTable(
  "verification_tokens",
  {
    identifier: varchar("identifier", { length: 255 }).notNull(),
    token: varchar("token", { length: 255 }).notNull(),
    expires: timestamp("expires").notNull(),
  },
  (table) => ({
    compositePk: primaryKey({ columns: [table.identifier, table.token] }),
  })
);
verificationTokens.enableRLS();

/**
 * That an account was deleted, written by the deletion itself. Only a row here proves it:
 * a missing row in `users` can also be a wrong address or a restored backup. It holds
 * nothing about the person, and has no foreign key because the user is gone.
 */
export const deletedAccounts = pgTable("deleted_accounts", {
  userId: uuid("user_id").primaryKey(),
  deletedAt: timestamp("deleted_at").defaultNow().notNull(),
});
deletedAccounts.enableRLS();

// Exercises table
export const exercises = pgTable(
  "exercises",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: varchar("name", { length: 100 }).notNull(),
    muscleGroup: muscleGroupEnum("muscle_group").notNull(),
    equipment: text("equipment"),
    isCustom: boolean("is_custom").default(false),
    /** Null for the library, and for a custom one whose owner is gone. */
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => ({
    muscleGroupIdx: index("idx_exercises_muscle_group").on(table.muscleGroup),
    userIdIdx: index("idx_exercises_user_id").on(table.userId),
  })
);
exercises.enableRLS();

// Workout templates table
export const workoutTemplates = pgTable(
  "workout_templates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 50 }).notNull(),
    dayNumber: integer("day_number").notNull(),
    /**
     * The relationship its coach wrote it in. Null: the athlete wrote it. It stays
     * after the end, so ask `isCoached` whether the template is Coached now.
     */
    coachRelationshipId: uuid("coach_relationship_id"),
    archivedAt: timestamp("archived_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => ({
    userIdIdx: index("idx_workout_templates_user_id").on(table.userId),
    dayNumberIdx: index("idx_workout_templates_day_number").on(table.dayNumber),
    coachRelationshipIdx: index("idx_workout_templates_coach_relationship").on(
      table.coachRelationshipId
    ),
    // Both columns, so a template cannot name the relationship of another client.
    coachedClientFk: foreignKey({
      name: "workout_templates_coached_client_fk",
      columns: [table.coachRelationshipId, table.userId],
      foreignColumns: [coachingRelationships.id, coachingRelationships.clientId],
    }),
  })
);
workoutTemplates.enableRLS();

// Template exercises table
export const templateExercises = pgTable(
  "template_exercises",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    templateId: uuid("template_id")
      .notNull()
      .references(() => workoutTemplates.id, { onDelete: "cascade" }),
    exerciseId: uuid("exercise_id")
      .notNull()
      .references(() => exercises.id, { onDelete: "restrict" }),
    orderIndex: integer("order_index").notNull(),
    sets: integer("sets").notNull(),
    mode: workoutModeEnum("mode").notNull().default("Reps"),
    repsMin: integer("reps_min"),
    repsMax: integer("reps_max"),
    targetSeconds: integer("target_seconds"),
    rpeTarget: integer("rpe_target"),
    restTimeSeconds: integer("rest_time_seconds").default(120),
  },
  (table) => ({
    templateIdIdx: index("idx_template_exercises_template_id").on(
      table.templateId
    ),
    exerciseIdIdx: index("idx_template_exercises_exercise_id").on(
      table.exerciseId
    ),
    exerciseModeUniqueIdx: uniqueIndex(
      "uq_template_exercises_template_exercise_mode"
    ).on(table.templateId, table.exerciseId, table.mode),
    modeTargetsCheck: check(
      "template_exercises_mode_targets_check",
      sql`(
        ("mode" = 'Reps' AND "reps_min" BETWEEN 1 AND 100 AND
          "reps_max" BETWEEN 1 AND 100 AND "reps_min" <= "reps_max" AND
          "target_seconds" IS NULL)
        OR
        ("mode" = 'Duration' AND "target_seconds" BETWEEN 1 AND 3600 AND
          "reps_min" IS NULL AND "reps_max" IS NULL)
      )`
    ),
  })
);
templateExercises.enableRLS();

// A stable, per-user device identity. One workout may assign one of these
// devices as its controller; other devices can still read the workout.
export const workoutDevices = pgTable(
  "workout_devices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    deviceId: varchar("device_id", { length: 128 }).notNull(),
    label: varchar("label", { length: 100 }),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    lastSeenAt: timestamp("last_seen_at").defaultNow().notNull(),
  },
  (table) => ({
    userIdIdx: index("idx_workout_devices_user_id").on(table.userId),
    userDeviceUniqueIdx: uniqueIndex("uq_workout_devices_user_device").on(
      table.userId,
      table.deviceId
    ),
  })
);
workoutDevices.enableRLS();

// Workout sessions table
export const workoutSessions = pgTable(
  "workout_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    templateId: uuid("template_id")
      .notNull()
      .references(() => workoutTemplates.id, { onDelete: "cascade" }),
    status: workoutStatusEnum("status").notNull().default("Active"),
    revision: integer("revision").notNull().default(0),
    controllerEpoch: integer("controller_epoch").notNull().default(1),
    controllerDeviceId: uuid("controller_device_id").references(
      () => workoutDevices.id,
      { onDelete: "set null" }
    ),
    templateName: varchar("template_name", { length: 50 }),
    templateDayNumber: integer("template_day_number"),
    startTime: timestamp("start_time").defaultNow().notNull(),
    endTime: timestamp("end_time"),
    durationMinutes: integer("duration_minutes"),
    completed: boolean("completed").default(false),
  },
  (table) => ({
    userIdIdx: index("idx_workout_sessions_user_id").on(table.userId),
    templateIdIdx: index("idx_workout_sessions_template_id").on(table.templateId),
    controllerDeviceIdx: index("idx_workout_sessions_controller_device_id").on(
      table.controllerDeviceId
    ),
    activeUserUniqueIdx: uniqueIndex("uq_workout_sessions_one_active_user")
      .on(table.userId)
      .where(sql`"status" = 'Active'`),
    revisionCheck: check(
      "workout_sessions_revision_check",
      sql`"revision" >= 0 AND "controller_epoch" > 0`
    ),
  })
);
workoutSessions.enableRLS();

// Session exercises table
export const sessionExercises = pgTable(
  "session_exercises",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => workoutSessions.id, { onDelete: "cascade" }),
    templateExerciseId: uuid("template_exercise_id").references(
      () => templateExercises.id,
      { onDelete: "set null" }
    ),
    exerciseId: uuid("exercise_id")
      .notNull()
      .references(() => exercises.id, { onDelete: "restrict" }),
    exerciseName: varchar("exercise_name", { length: 100 }),
    orderIndex: integer("order_index").notNull(),
    setCount: integer("set_count").notNull().default(1),
    mode: workoutModeEnum("mode").notNull().default("Reps"),
    repsMin: integer("reps_min"),
    repsMax: integer("reps_max"),
    targetSeconds: integer("target_seconds"),
    rpeTarget: integer("rpe_target"),
    restTimeSeconds: integer("rest_time_seconds").notNull().default(120),
  },
  (table) => ({
    sessionIdIdx: index("idx_session_exercises_session_id").on(table.sessionId),
    exerciseIdIdx: index("idx_session_exercises_exercise_id").on(table.exerciseId),
    // Every save of a template deletes the rows that this names.
    templateExerciseIdIdx: index("idx_session_exercises_template_exercise_id").on(
      table.templateExerciseId
    ),
    sessionOrderUniqueIdx: uniqueIndex("uq_session_exercises_session_order").on(
      table.sessionId,
      table.orderIndex
    ),
    modeTargetsCheck: check(
      "session_exercises_mode_targets_check",
      sql`(
        ("mode" = 'Reps' AND "reps_min" BETWEEN 1 AND 100 AND
          "reps_max" BETWEEN 1 AND 100 AND "reps_min" <= "reps_max" AND
          "target_seconds" IS NULL)
        OR
        ("mode" = 'Duration' AND "target_seconds" BETWEEN 1 AND 3600 AND
          "reps_min" IS NULL AND "reps_max" IS NULL)
      )`
    ),
  })
);
sessionExercises.enableRLS();

// Session sets table
export const sessionSets = pgTable(
  "session_sets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionExerciseId: uuid("session_exercise_id")
      .notNull()
      .references(() => sessionExercises.id, { onDelete: "cascade" }),
    setNumber: integer("set_number").notNull(),
    status: setStatusEnum("status").notNull().default("Pending"),
    mode: workoutModeEnum("mode").notNull().default("Reps"),
    weight: decimal("weight", { precision: 5, scale: 2 }).notNull(),
    reps: integer("reps").notNull(),
    externalLoadKg: decimal("external_load_kg", {
      precision: 7,
      scale: 3,
      mode: "number",
    })
      .notNull()
      .default(0),
    actualReps: integer("actual_reps"),
    actualSeconds: integer("actual_seconds"),
    rpe: integer("rpe"),
    completedAt: timestamp("completed_at"),
    completed: boolean("completed").default(false),
  },
  (table) => ({
    sessionExerciseIdIdx: index("idx_session_sets_session_exercise_id").on(
      table.sessionExerciseId
    ),
    setPositionUniqueIdx: uniqueIndex("uq_session_sets_exercise_set_number").on(
      table.sessionExerciseId,
      table.setNumber
    ),
    resultCheck: check(
      "session_sets_status_result_check",
      sql`(
        ("status" IN ('Pending', 'Skipped') AND "actual_reps" IS NULL AND
          "actual_seconds" IS NULL AND "completed_at" IS NULL)
        OR
        ("status" = 'Completed' AND "external_load_kg" BETWEEN 0 AND 1000 AND
          (("mode" = 'Reps' AND "actual_reps" BETWEEN 1 AND 100 AND
            "actual_seconds" IS NULL) OR
           ("mode" = 'Duration' AND "actual_seconds" BETWEEN 1 AND 3600 AND
            "actual_reps" IS NULL)))
      )`
    ),
    rpeCheck: check(
      "session_sets_rpe_check",
      sql`"rpe" IS NULL OR "rpe" BETWEEN 6 AND 10`
    ),
  })
);
sessionSets.enableRLS();

export const operationReceipts = pgTable(
  "operation_receipts",
  {
    operationId: uuid("operation_id").primaryKey(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => workoutSessions.id, { onDelete: "cascade" }),
    controllerEpoch: integer("controller_epoch").notNull(),
    expectedRevision: integer("expected_revision").notNull(),
    commandType: varchar("command_type", { length: 40 }).notNull(),
    result: jsonb("result").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => ({
    sessionIdx: index("idx_operation_receipts_session_id").on(table.sessionId),
    commandRevisionCheck: check(
      "operation_receipts_revision_check",
      sql`"controller_epoch" > 0 AND "expected_revision" >= 0`
    ),
  })
);
operationReceipts.enableRLS();

export const restPeriods = pgTable(
  "rest_periods",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => workoutSessions.id, { onDelete: "cascade" }),
    completedSetId: uuid("completed_set_id").references(() => sessionSets.id, {
      onDelete: "set null",
    }),
    currentSetId: uuid("current_set_id").references(() => sessionSets.id, {
      onDelete: "set null",
    }),
    status: restStatusEnum("status").notNull().default("Scheduled"),
    token: uuid("token").notNull().defaultRandom(),
    dueAt: timestamp("due_at").notNull(),
    controllerEpoch: integer("controller_epoch").notNull(),
    nextExerciseName: varchar("next_exercise_name", { length: 100 }),
    nextSetNumber: integer("next_set_number"),
    nextSetCount: integer("next_set_count"),
    nextMode: workoutModeEnum("next_mode"),
    nextRepsMin: integer("next_reps_min"),
    nextRepsMax: integer("next_reps_max"),
    nextTargetSeconds: integer("next_target_seconds"),
    qstashMessageId: varchar("qstash_message_id", { length: 255 }),
    firedAt: timestamp("fired_at"),
    cancelledAt: timestamp("cancelled_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => ({
    sessionIdx: index("idx_rest_periods_session_id").on(table.sessionId),
    // Without these two, deleting a set reads every rest there is.
    completedSetIdx: index("idx_rest_periods_completed_set_id").on(table.completedSetId),
    currentSetIdx: index("idx_rest_periods_current_set_id").on(table.currentSetId),
    tokenUniqueIdx: uniqueIndex("uq_rest_periods_token").on(table.token),
    currentScheduledUniqueIdx: uniqueIndex("uq_rest_periods_current_scheduled")
      .on(table.sessionId)
      .where(sql`"status" = 'Scheduled'`),
    epochCheck: check(
      "rest_periods_epoch_check",
      sql`"controller_epoch" > 0`
    ),
  })
);
restPeriods.enableRLS();

export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    deviceId: uuid("device_id")
      .notNull()
      .references(() => workoutDevices.id, { onDelete: "cascade" }),
    endpoint: text("endpoint").notNull(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    workerVersion: varchar("worker_version", { length: 100 }),
    installed: boolean("installed").notNull().default(false),
    readinessPassedAt: timestamp("readiness_passed_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
    revokedAt: timestamp("revoked_at"),
  },
  (table) => ({
    deviceIdx: index("idx_push_subscriptions_device_id").on(table.deviceId),
    endpointUniqueIdx: uniqueIndex("uq_push_subscriptions_endpoint").on(
      table.endpoint
    ),
    activeDeviceUniqueIdx: uniqueIndex(
      "uq_push_subscriptions_active_device"
    )
      .on(table.deviceId)
      .where(sql`"revoked_at" IS NULL`),
  })
);
pushSubscriptions.enableRLS();

export const readinessAttempts = pgTable(
  "readiness_attempts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    deviceId: uuid("device_id")
      .notNull()
      .references(() => workoutDevices.id, { onDelete: "cascade" }),
    subscriptionId: uuid("subscription_id").references(
      () => pushSubscriptions.id,
      { onDelete: "set null" }
    ),
    nonce: uuid("nonce").notNull().defaultRandom(),
    status: readinessStatusEnum("status").notNull().default("Pending"),
    dispatchedAt: timestamp("dispatched_at"),
    acknowledgedAt: timestamp("acknowledged_at"),
    expiresAt: timestamp("expires_at").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => ({
    deviceIdx: index("idx_readiness_attempts_device_id").on(table.deviceId),
    subscriptionIdx: index("idx_readiness_attempts_subscription_id").on(table.subscriptionId),
    nonceUniqueIdx: uniqueIndex("uq_readiness_attempts_nonce").on(table.nonce),
  })
);
readinessAttempts.enableRLS();

export const deliveryEvents = pgTable(
  "delivery_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // An event goes with its rest or its readiness test. Left behind without either, it
    // would belong to nobody, and no account deletion could find it.
    restPeriodId: uuid("rest_period_id").references(() => restPeriods.id, {
      onDelete: "cascade",
    }),
    readinessAttemptId: uuid("readiness_attempt_id").references(
      () => readinessAttempts.id,
      { onDelete: "cascade" }
    ),
    subscriptionId: uuid("subscription_id").references(
      () => pushSubscriptions.id,
      { onDelete: "set null" }
    ),
    eventType: varchar("event_type", { length: 40 }).notNull(),
    providerMessageId: varchar("provider_message_id", { length: 255 }),
    latencyMs: integer("latency_ms"),
    detail: jsonb("detail"),
    occurredAt: timestamp("occurred_at").defaultNow().notNull(),
  },
  (table) => ({
    restIdx: index("idx_delivery_events_rest_period_id").on(table.restPeriodId),
    readinessIdx: index("idx_delivery_events_readiness_attempt_id").on(
      table.readinessAttemptId
    ),
    subscriptionIdx: index("idx_delivery_events_subscription_id").on(table.subscriptionId),
    occurredIdx: index("idx_delivery_events_occurred_at").on(table.occurredAt),
  })
);
deliveryEvents.enableRLS();

/** A user is a Coach if and only if this row exists. */
export const coachProfiles = pgTable("coach_profiles", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "restrict" }),
  /** Shown to a client on the invite page. */
  displayName: varchar("display_name", { length: 80 }).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});
coachProfiles.enableRLS();

// One row per coach and client. Inviting a former client reuses their row.
export const coachingRelationships = pgTable(
  "coaching_relationships",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    coachId: uuid("coach_id")
      .notNull()
      .references(() => coachProfiles.userId, { onDelete: "restrict" }),
    /** Null until a first invite is accepted. */
    clientId: uuid("client_id").references(() => users.id, {
      onDelete: "cascade",
    }),
    status: coachingStatusEnum("status").notNull().default("Invited"),
    /** The coach's own name for the client. */
    clientLabel: varchar("client_label", { length: 80 }).notNull(),
    /** SHA-256 of the token in the link. The token itself is never stored. */
    inviteTokenHash: varchar("invite_token_hash", { length: 64 }),
    inviteExpiresAt: timestamp("invite_expires_at"),
    /** The first local date of client data the coach may read. */
    startDate: date("start_date").notNull(),
    /** ISO weekday: 1 is Monday. */
    checkinWeekday: smallint("checkin_weekday").notNull(),
    /**
     * The client's IANA zone when they accepted. It fixes the instant at which
     * `start_date` begins. `users.time_zone` follows the device, so it cannot.
     */
    timeZone: varchar("time_zone", { length: 64 }),
    consentVersion: varchar("consent_version", { length: 20 }),
    consentedAt: timestamp("consented_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    acceptedAt: timestamp("accepted_at"),
    /** Stays set while a former client is invited again. */
    endedAt: timestamp("ended_at"),
    /** Null also when that account is gone. */
    endedBy: uuid("ended_by").references(() => users.id, {
      onDelete: "set null",
    }),
  },
  (table) => ({
    // `id` alone is unique already. The key of a template needs both.
    idClientUnique: unique("uq_coaching_relationships_id_client").on(
      table.id,
      table.clientId
    ),
    inviteTokenUniqueIdx: uniqueIndex(
      "uq_coaching_relationships_invite_token"
    ).on(table.inviteTokenHash),
    activeClientUniqueIdx: uniqueIndex("uq_coaching_relationships_active_client")
      .on(table.clientId)
      .where(sql`"status" = 'Active'`),
    pairUniqueIdx: uniqueIndex("uq_coaching_relationships_pair")
      .on(table.coachId, table.clientId)
      .where(sql`"client_id" IS NOT NULL`),
    coachStatusIdx: index("idx_coaching_relationships_coach_status").on(
      table.coachId,
      table.status
    ),
    clientIdx: index("idx_coaching_relationships_client_id").on(table.clientId),
    endedByIdx: index("idx_coaching_relationships_ended_by").on(table.endedBy),
    stateCheck: check(
      "coaching_relationships_state_check",
      sql`(
        ("status" = 'Invited' AND "invite_token_hash" IS NOT NULL AND
          "invite_expires_at" IS NOT NULL AND
          ("client_id" IS NULL) = ("ended_at" IS NULL) AND
          ("client_id" IS NULL) = ("time_zone" IS NULL) AND
          "consent_version" IS NULL AND "consented_at" IS NULL AND
          "accepted_at" IS NULL AND "ended_by" IS NULL)
        OR
        ("status" = 'Active' AND "client_id" IS NOT NULL AND
          "time_zone" IS NOT NULL AND
          "consent_version" IS NOT NULL AND "consented_at" IS NOT NULL AND
          "accepted_at" IS NOT NULL AND "invite_token_hash" IS NULL AND
          "invite_expires_at" IS NULL AND "ended_at" IS NULL AND
          "ended_by" IS NULL)
        OR
        ("status" = 'Ended' AND "client_id" IS NOT NULL AND
          "time_zone" IS NOT NULL AND "ended_at" IS NOT NULL AND
          num_nulls("consent_version", "consented_at", "accepted_at") IN (0, 3) AND
          ("consented_at" IS NULL OR "consented_at" <= "ended_at") AND
          "invite_token_hash" IS NULL AND "invite_expires_at" IS NULL)
      )`
    ),
    notSelfCheck: check(
      "coaching_relationships_not_self_check",
      sql`"coach_id" <> "client_id"`
    ),
    checkinWeekdayCheck: check(
      "coaching_relationships_checkin_weekday_check",
      sql`"checkin_weekday" BETWEEN 1 AND 7`
    ),
  })
);
coachingRelationships.enableRLS();

/**
 * What a client agreed to, one row for each accepted period. Accepting adds a row
 * and ending closes it. Nothing else changes one, so it still proves the consent
 * after a new invite has cleared the relationship's own columns.
 */
export const coachingConsents = pgTable(
  "coaching_consents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    relationshipId: uuid("relationship_id")
      .notNull()
      .references(() => coachingRelationships.id, { onDelete: "cascade" }),
    consentVersion: varchar("consent_version", { length: 20 }).notNull(),
    /** The language the text was shown in. */
    locale: varchar("locale", { length: 10 }).notNull(),
    /** As the text showed it. */
    coachName: varchar("coach_name", { length: 80 }).notNull(),
    startDate: date("start_date").notNull(),
    checkinWeekday: smallint("checkin_weekday").notNull(),
    timeZone: varchar("time_zone", { length: 64 }).notNull(),
    consentedAt: timestamp("consented_at").notNull(),
    endedAt: timestamp("ended_at"),
    /** Null also when that account is gone. */
    endedBy: uuid("ended_by").references(() => users.id, {
      onDelete: "set null",
    }),
  },
  (table) => ({
    openUniqueIdx: uniqueIndex("uq_coaching_consents_open")
      .on(table.relationshipId)
      .where(sql`"ended_at" IS NULL`),
    relationshipIdx: index("idx_coaching_consents_relationship").on(
      table.relationshipId
    ),
    endedByIdx: index("idx_coaching_consents_ended_by").on(table.endedBy),
    endCheck: check(
      "coaching_consents_end_check",
      sql`CASE WHEN "ended_at" IS NULL THEN "ended_by" IS NULL
        ELSE "ended_at" >= "consented_at" END`
    ),
  })
);
coachingConsents.enableRLS();

/** A decimal column that holds every value of its limit as it was given. */
const limitedDecimal = (name: string, { max, decimals }: NumberLimit) =>
  decimal(name, {
    precision: String(max).length + decimals,
    scale: decimals,
    mode: "number",
  });

/** Refuses a number or date outside its limit. Null passes. */
const rangeCheck = <Limits extends Record<string, Limit>>(
  name: string,
  columns: Record<keyof Limits, { name: string }>,
  limits: Limits
) => {
  const literal = (end: number | string) => (typeof end === "string" ? `'${end}'` : end);
  const ranges = Object.entries(limits).flatMap(([field, limit]) => {
    if ("maxLength" in limit) return [];
    const { min, max } = limit;
    return `"${columns[field].name}" BETWEEN ${literal(min)} AND ${literal(max)}`;
  });
  return check(name, sql.raw(ranges.join(" AND\n        ")));
};

/**
 * What a client writes about themself for one coach. Both of them read it. A failed
 * check or not-null prints the whole row in the log of Postgres, so an input must
 * refuse first what this table would.
 */
export const clientProfiles = pgTable(
  "client_profiles",
  {
    relationshipId: uuid("relationship_id")
      .primaryKey()
      .references(() => coachingRelationships.id, { onDelete: "cascade" }),
    birthYear: smallint("birth_year"),
    heightCm: limitedDecimal("height_cm", INTAKE_LIMITS.heightCm),
    goal: text("goal"),
    targetWeightKg: limitedDecimal("target_weight_kg", INTAKE_LIMITS.targetWeightKg),
    targetDate: date("target_date"),
    activityLevel: text("activity_level"),
    allergies: text("allergies"),
    dislikedFoods: text("disliked_foods"),
    foodRestrictions: text("food_restrictions"),
    medication: text("medication"),
    updatedAt: timestamp("updated_at").notNull(),
  },
  (table) => ({
    rangeCheck: rangeCheck("client_profiles_range_check", table, INTAKE_LIMITS),
  })
);
clientProfiles.enableRLS();

/** What a coach keeps about a client. The client never receives any of it. */
export const coachNotes = pgTable(
  "coach_notes",
  {
    relationshipId: uuid("relationship_id")
      .primaryKey()
      .references(() => coachingRelationships.id, { onDelete: "cascade" }),
    planLabel: varchar("plan_label", { length: NOTES_LIMITS.planLabel.maxLength }),
    nextPaymentDate: date("next_payment_date"),
    notes: text("notes"),
    updatedAt: timestamp("updated_at").notNull(),
  },
  (table) => ({
    rangeCheck: rangeCheck("coach_notes_range_check", table, NOTES_LIMITS),
  })
);
coachNotes.enableRLS();

/** The coach writes them and both read them. A row holds until the next one starts. */
export const dailyTargets = pgTable(
  "daily_targets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    relationshipId: uuid("relationship_id")
      .notNull()
      .references(() => coachingRelationships.id, { onDelete: "cascade" }),
    /** The first day of a Coaching week. */
    effectiveFrom: date("effective_from").notNull(),
    steps: integer("steps"),
    caloriesKcal: integer("calories_kcal"),
    proteinG: integer("protein_g"),
    carbsG: integer("carbs_g"),
    fatG: integer("fat_g"),
    sleepHours: limitedDecimal("sleep_hours", TARGET_LIMITS.sleepHours),
    cardioMinutesWeek: integer("cardio_minutes_week"),
    workoutsWeek: smallint("workouts_week"),
    waterL: limitedDecimal("water_l", TARGET_LIMITS.waterL),
    updatedAt: timestamp("updated_at").notNull(),
  },
  (table) => ({
    weekUniqueIdx: uniqueIndex("uq_daily_targets_week").on(
      table.relationshipId,
      table.effectiveFrom
    ),
    rangeCheck: rangeCheck("daily_targets_range_check", table, {
      effectiveFrom: EFFECTIVE_FROM_LIMIT,
      ...TARGET_LIMITS,
    }),
  })
);
dailyTargets.enableRLS();

/**
 * What a client logged for one of their own days. It is theirs and not of one
 * relationship: a coach reads the days from the start date on.
 */
export const dailyCheckins = pgTable(
  "daily_checkins",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** The date where the client was, as their device named it. */
    localDate: date("local_date").notNull(),
    weightKg: limitedDecimal("weight_kg", DAY_LIMITS.weightKg),
    caloriesKcal: integer("calories_kcal"),
    proteinG: integer("protein_g"),
    carbsG: integer("carbs_g"),
    fatG: integer("fat_g"),
    sleepHours: limitedDecimal("sleep_hours", DAY_LIMITS.sleepHours),
    steps: integer("steps"),
    cardioMinutes: integer("cardio_minutes"),
    updatedAt: timestamp("updated_at").notNull(),
  },
  (table) => ({
    dayUniqueIdx: uniqueIndex("uq_daily_checkins_day").on(table.userId, table.localDate),
    rangeCheck: rangeCheck("daily_checkins_range_check", table, {
      localDate: CHECKIN_DATE_LIMIT,
      ...DAY_LIMITS,
    }),
  })
);
dailyCheckins.enableRLS();

/**
 * What a client answered about one Coaching week. A row exists once it was sent. The
 * input needs every score, and the columns do not: a failed not-null prints the row.
 */
export const weeklyCheckins = pgTable(
  "weekly_checkins",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    relationshipId: uuid("relationship_id")
      .notNull()
      .references(() => coachingRelationships.id, { onDelete: "cascade" }),
    /** The first day of that Coaching week. */
    weekStart: date("week_start").notNull(),
    adherence: smallint("adherence"),
    hunger: smallint("hunger"),
    sleepQuality: smallint("sleep_quality"),
    energy: smallint("energy"),
    stress: smallint("stress"),
    drive: smallint("drive"),
    summary: text("summary"),
    updatedAt: timestamp("updated_at").notNull(),
  },
  (table) => ({
    weekUniqueIdx: uniqueIndex("uq_weekly_checkins_week").on(
      table.relationshipId,
      table.weekStart
    ),
    rangeCheck: rangeCheck("weekly_checkins_range_check", table, {
      weekStart: CHECKIN_DATE_LIMIT,
      ...SCORE_LIMITS,
    }),
  })
);
weeklyCheckins.enableRLS();

/**
 * What a coach wrote about one Coaching week. `draft` is theirs alone. The client reads
 * `feedback`, and the state check keeps it empty until the week is marked as reviewed.
 */
export const weeklyReviews = pgTable(
  "weekly_reviews",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    relationshipId: uuid("relationship_id")
      .notNull()
      .references(() => coachingRelationships.id, { onDelete: "cascade" }),
    /** The first day of that Coaching week. */
    weekStart: date("week_start").notNull(),
    /** Null: the same as `feedback`. Empty: the coach cleared the text. */
    draft: text("draft"),
    feedback: text("feedback"),
    /** When it was last marked. It stays when the week is opened again. */
    reviewedAt: timestamp("reviewed_at"),
    /** Set while the client may change the week again. */
    reopenedAt: timestamp("reopened_at"),
    /** Names what the coach saw when they marked it. */
    reviewedVersion: text("reviewed_version"),
    updatedAt: timestamp("updated_at").notNull(),
  },
  (table) => ({
    weekUniqueIdx: uniqueIndex("uq_weekly_reviews_week").on(
      table.relationshipId,
      table.weekStart
    ),
    rangeCheck: rangeCheck("weekly_reviews_range_check", table, {
      weekStart: CHECKIN_DATE_LIMIT,
    }),
    stateCheck: check(
      "weekly_reviews_state_check",
      sql`("reviewed_at" IS NULL) = ("reviewed_version" IS NULL) AND
        ("reviewed_at" IS NOT NULL OR ("feedback" IS NULL AND "reopened_at" IS NULL))`
    ),
  })
);
weeklyReviews.enableRLS();

// Relations
export const usersRelations = relations(users, ({ many }) => ({
  accounts: many(accounts),
  sessions: many(sessions),
  exercises: many(exercises),
  workoutTemplates: many(workoutTemplates),
  workoutSessions: many(workoutSessions),
  workoutDevices: many(workoutDevices),
}));

export const accountsRelations = relations(accounts, ({ one }) => ({
  user: one(users, {
    fields: [accounts.userId],
    references: [users.id],
  }),
}));

export const sessionsRelations = relations(sessions, ({ one }) => ({
  user: one(users, {
    fields: [sessions.userId],
    references: [users.id],
  }),
}));

export const exercisesRelations = relations(exercises, ({ one, many }) => ({
  user: one(users, {
    fields: [exercises.userId],
    references: [users.id],
  }),
  templateExercises: many(templateExercises),
  sessionExercises: many(sessionExercises),
}));

export const workoutTemplatesRelations = relations(
  workoutTemplates,
  ({ one, many }) => ({
    user: one(users, {
      fields: [workoutTemplates.userId],
      references: [users.id],
    }),
    templateExercises: many(templateExercises),
    workoutSessions: many(workoutSessions),
  })
);

export const workoutDevicesRelations = relations(
  workoutDevices,
  ({ one, many }) => ({
    user: one(users, {
      fields: [workoutDevices.userId],
      references: [users.id],
    }),
    controlledSessions: many(workoutSessions),
    pushSubscriptions: many(pushSubscriptions),
    readinessAttempts: many(readinessAttempts),
  })
);

export const templateExercisesRelations = relations(
  templateExercises,
  ({ one }) => ({
    template: one(workoutTemplates, {
      fields: [templateExercises.templateId],
      references: [workoutTemplates.id],
    }),
    exercise: one(exercises, {
      fields: [templateExercises.exerciseId],
      references: [exercises.id],
    }),
  })
);

export const workoutSessionsRelations = relations(
  workoutSessions,
  ({ one, many }) => ({
    user: one(users, {
      fields: [workoutSessions.userId],
      references: [users.id],
    }),
    template: one(workoutTemplates, {
      fields: [workoutSessions.templateId],
      references: [workoutTemplates.id],
    }),
    controllerDevice: one(workoutDevices, {
      fields: [workoutSessions.controllerDeviceId],
      references: [workoutDevices.id],
    }),
    sessionExercises: many(sessionExercises),
    operationReceipts: many(operationReceipts),
    restPeriods: many(restPeriods),
  })
);

export const sessionExercisesRelations = relations(
  sessionExercises,
  ({ one, many }) => ({
    session: one(workoutSessions, {
      fields: [sessionExercises.sessionId],
      references: [workoutSessions.id],
    }),
    exercise: one(exercises, {
      fields: [sessionExercises.exerciseId],
      references: [exercises.id],
    }),
    sessionSets: many(sessionSets),
  })
);

export const sessionSetsRelations = relations(sessionSets, ({ one }) => ({
  sessionExercise: one(sessionExercises, {
    fields: [sessionSets.sessionExerciseId],
    references: [sessionExercises.id],
  }),
}));

export const operationReceiptsRelations = relations(
  operationReceipts,
  ({ one }) => ({
    session: one(workoutSessions, {
      fields: [operationReceipts.sessionId],
      references: [workoutSessions.id],
    }),
  })
);

export const restPeriodsRelations = relations(restPeriods, ({ one, many }) => ({
  session: one(workoutSessions, {
    fields: [restPeriods.sessionId],
    references: [workoutSessions.id],
  }),
  completedSet: one(sessionSets, {
    fields: [restPeriods.completedSetId],
    references: [sessionSets.id],
    relationName: "completedRestSet",
  }),
  currentSet: one(sessionSets, {
    fields: [restPeriods.currentSetId],
    references: [sessionSets.id],
    relationName: "currentRestSet",
  }),
  deliveryEvents: many(deliveryEvents),
}));

export const pushSubscriptionsRelations = relations(
  pushSubscriptions,
  ({ one, many }) => ({
    device: one(workoutDevices, {
      fields: [pushSubscriptions.deviceId],
      references: [workoutDevices.id],
    }),
    readinessAttempts: many(readinessAttempts),
    deliveryEvents: many(deliveryEvents),
  })
);

export const readinessAttemptsRelations = relations(
  readinessAttempts,
  ({ one, many }) => ({
    device: one(workoutDevices, {
      fields: [readinessAttempts.deviceId],
      references: [workoutDevices.id],
    }),
    subscription: one(pushSubscriptions, {
      fields: [readinessAttempts.subscriptionId],
      references: [pushSubscriptions.id],
    }),
    deliveryEvents: many(deliveryEvents),
  })
);

export const deliveryEventsRelations = relations(deliveryEvents, ({ one }) => ({
  restPeriod: one(restPeriods, {
    fields: [deliveryEvents.restPeriodId],
    references: [restPeriods.id],
  }),
  readinessAttempt: one(readinessAttempts, {
    fields: [deliveryEvents.readinessAttemptId],
    references: [readinessAttempts.id],
  }),
  subscription: one(pushSubscriptions, {
    fields: [deliveryEvents.subscriptionId],
    references: [pushSubscriptions.id],
  }),
}));

// Export types
export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;

export type Exercise = typeof exercises.$inferSelect;
export type NewExercise = typeof exercises.$inferInsert;

export type WorkoutTemplate = typeof workoutTemplates.$inferSelect;
export type NewWorkoutTemplate = typeof workoutTemplates.$inferInsert;

export type TemplateExercise = typeof templateExercises.$inferSelect;
export type NewTemplateExercise = typeof templateExercises.$inferInsert;

export type WorkoutDevice = typeof workoutDevices.$inferSelect;
export type NewWorkoutDevice = typeof workoutDevices.$inferInsert;

export type WorkoutSession = typeof workoutSessions.$inferSelect;
export type NewWorkoutSession = typeof workoutSessions.$inferInsert;

export type SessionExercise = typeof sessionExercises.$inferSelect;
export type NewSessionExercise = typeof sessionExercises.$inferInsert;

export type SessionSet = typeof sessionSets.$inferSelect;
export type NewSessionSet = typeof sessionSets.$inferInsert;

export type OperationReceipt = typeof operationReceipts.$inferSelect;
export type NewOperationReceipt = typeof operationReceipts.$inferInsert;

export type RestPeriod = typeof restPeriods.$inferSelect;
export type NewRestPeriod = typeof restPeriods.$inferInsert;

export type PushSubscription = typeof pushSubscriptions.$inferSelect;
export type NewPushSubscription = typeof pushSubscriptions.$inferInsert;

export type ReadinessAttempt = typeof readinessAttempts.$inferSelect;
export type NewReadinessAttempt = typeof readinessAttempts.$inferInsert;

export type DeliveryEvent = typeof deliveryEvents.$inferSelect;
export type NewDeliveryEvent = typeof deliveryEvents.$inferInsert;

export type CoachProfile = typeof coachProfiles.$inferSelect;
export type NewCoachProfile = typeof coachProfiles.$inferInsert;

export type CoachingRelationship = typeof coachingRelationships.$inferSelect;
export type NewCoachingRelationship = typeof coachingRelationships.$inferInsert;

export type CoachingConsent = typeof coachingConsents.$inferSelect;
export type NewCoachingConsent = typeof coachingConsents.$inferInsert;

// NextAuth types
export type Account = typeof accounts.$inferSelect;
export type NewAccount = typeof accounts.$inferInsert;

export type Session = typeof sessions.$inferSelect;
export type NewSession = typeof sessions.$inferInsert;

export type VerificationToken = typeof verificationTokens.$inferSelect;
export type NewVerificationToken = typeof verificationTokens.$inferInsert;
