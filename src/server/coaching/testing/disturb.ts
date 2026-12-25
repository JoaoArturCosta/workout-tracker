import { eq, getTableName, inArray, sql, type SQL } from "drizzle-orm";
import { getTableConfig, type PgColumn, type PgTable } from "drizzle-orm/pg-core";

import { addDays } from "@/lib/coaching/weeks";
import type { Database } from "@/lib/db";
import { tables, type StoredRow } from "./harness";
import {
  RELATIONSHIPS,
  START_DATE,
  type OwnedMarker,
  type Person,
  type Relationship,
  type RelationshipName,
  type World,
} from "./world";

// Changes everything a reader may not read. An answer that then differs came from
// something they may not read, also when it is a count, a total or a column
// that no marker covers.

const INTAKE = [
  "birth_year",
  "height_cm",
  "goal",
  "target_weight_kg",
  "target_date",
  "activity_level",
  "allergies",
  "disliked_foods",
  "food_restrictions",
  "medication",
];
const TARGETS = [
  "effective_from",
  "steps",
  "calories_kcal",
  "protein_g",
  "carbs_g",
  "fat_g",
  "sleep_hours",
  "cardio_minutes_week",
  "workouts_week",
  "water_l",
  // The day they were set.
  "updated_at",
];
const DAYS = [
  "local_date",
  "weight_kg",
  "calories_kcal",
  "protein_g",
  "carbs_g",
  "fat_g",
  "sleep_hours",
  "steps",
  "cardio_minutes",
  // When they were changed last.
  "updated_at",
];
const WEEKLY = [
  "week_start",
  "adherence",
  "hunger",
  "sleep_quality",
  "energy",
  "stress",
  "drive",
  "summary",
  "updated_at",
];
/** Of a review. The draft, and when the coach last typed, are not here. */
const PUBLISHED = ["week_start", "feedback", "reviewed_at", "reopened_at"];
// Only how many there are in a week.
const WORKOUTS = ["user_id", "status", "start_time"];

/**
 * What a `coach.*` answer may depend on, for the coach's own rows and those of an
 * Active client. Everything else is changed. Add a column when a phase lets the
 * coach read it, together with its line in the consent text.
 */
const COACH_MAY_READ: Record<string, readonly string[]> = {
  coach_profiles: ["user_id"],
  coaching_relationships: [
    "id",
    "coach_id",
    "client_id",
    "status",
    "client_label",
    "invite_expires_at",
    "start_date",
    "checkin_weekday",
    "time_zone",
    // Nobody waits for a week that ended before it.
    "accepted_at",
  ],
  users: ["id", "name", "email"],
  // `created_at` decides the order of two templates on one day.
  // `updated_at` is the version that a save names. The consent text covers templates.
  workout_templates: [
    "id",
    "user_id",
    "name",
    "day_number",
    "archived_at",
    "created_at",
    "updated_at",
  ],
  template_exercises: [
    "id",
    "template_id",
    "exercise_id",
    "order_index",
    "sets",
    "mode",
    "reps_min",
    "reps_max",
    "target_seconds",
    "rpe_target",
    "rest_time_seconds",
  ],
  exercises: ["id", "user_id", "name", "muscle_group", "equipment", "is_custom"],
  workout_sessions: ["id", "user_id", "template_id", "template_name", "status", "start_time"],
  session_exercises: [
    "id",
    "session_id",
    "exercise_id",
    "exercise_name",
    "order_index",
    "mode",
  ],
  session_sets: [
    "id",
    "session_exercise_id",
    "set_number",
    "status",
    "external_load_kg",
    "actual_reps",
    "actual_seconds",
    "rpe",
  ],
  client_profiles: INTAKE,
  coach_notes: ["plan_label", "next_payment_date", "notes"],
  daily_targets: TARGETS,
  daily_checkins: DAYS,
  weekly_checkins: WEEKLY,
  weekly_reviews: [...PUBLISHED, "draft", "reviewed_version"],
};

/**
 * What a `coaching.*` or `checkin.*` answer may depend on, for a client's own Active
 * relationship and their own days and workouts.
 * Their coach's notes are not here, and neither is their own ended relationship.
 */
const CLIENT_MAY_READ: Record<string, readonly string[]> = {
  coach_profiles: ["user_id", "display_name"],
  coaching_relationships: [
    "id",
    "coach_id",
    "client_id",
    "status",
    "start_date",
    "checkin_weekday",
    "time_zone",
  ],
  client_profiles: INTAKE,
  daily_targets: TARGETS,
  daily_checkins: DAYS,
  weekly_checkins: WEEKLY,
  weekly_reviews: PUBLISHED,
  workout_sessions: WORKOUTS,
};

/**
 * What a `template.*` query may depend on, for the reader's own templates. Of their
 * coaching it says only whether it is Active, which is what makes a template Coached.
 */
const ATHLETE_MAY_READ: Record<string, readonly string[]> = {
  coaching_relationships: ["id", "status"],
  workout_templates: [...COACH_MAY_READ.workout_templates],
  template_exercises: [...COACH_MAY_READ.template_exercises],
  // Not whose it is.
  exercises: ["id", "name", "muscle_group", "equipment", "is_custom", "created_at"],
};
/**
 * What `checkin.reviews` may depend on, for every relationship that the reader is or was
 * the client of. Their own terms say whether they can still change a week.
 */
const FEEDBACK_MAY_READ: Record<string, readonly string[]> = {
  coach_profiles: ["user_id", "display_name"],
  coaching_relationships: [
    "id",
    "coach_id",
    "client_id",
    "status",
    "start_date",
    "checkin_weekday",
    "time_zone",
  ],
  weekly_reviews: PUBLISHED,
};
const MAY_READ = {
  coach: COACH_MAY_READ,
  client: CLIENT_MAY_READ,
  athlete: ATHLETE_MAY_READ,
  feedback: FEEDBACK_MAY_READ,
};
/**
 * `athlete`: a client who reads their own templates. `feedback`: someone who reads what
 * was published to them, with a coach or without.
 */
export type Side = keyof typeof MAY_READ;
/** Each row of these belongs to one relationship. */
const OF_RELATIONSHIP = [
  "client_profiles",
  "coach_notes",
  "daily_targets",
  "weekly_checkins",
  "weekly_reviews",
];

// Far enough to pass today: an answer may say no more than whether a date is over.
const FAR = sql.raw("interval '20 years'");

/** Another value for a column. A time moves back, so that a hidden row stays hidden. */
const another = (column: PgColumn): SQL => {
  const type = column.getSQLType();
  const old = sql`${sql.identifier(column.name)}`;
  if (column.enumValues?.length && !/^(text|varchar)/.test(type)) {
    const [first, second] = column.enumValues;
    const name = sql.identifier(type);
    return sql`case when ${old} = ${first}::${name} then ${second}::${name} else ${first}::${name} end`;
  }
  const length = /^varchar\((\d+)\)$/.exec(type)?.[1];
  if (length) return sql`left('~' || coalesce(${old}, ''), ${sql.raw(length)})`;
  if (type === "text") return sql`'~' || coalesce(${old}, '')`;
  if (/^(integer|smallint|bigint|numeric|real|double)/.test(type)) {
    // 9 is a valid RPE too.
    return sql`coalesce(${old}, 8) + 1`;
  }
  if (type === "boolean") return sql`not coalesce(${old}, false)`;
  if (type.startsWith("timestamp")) return sql`coalesce(${old}, now()) - ${FAR}`;
  if (type === "date") return sql`(coalesce(${old}, current_date) - ${FAR})::date`;
  if (type === "jsonb") return sql`'{"changed":true}'::jsonb`;
  if (type === "uuid") return sql`gen_random_uuid()`;
  throw new Error(`Say how to change a ${type}, for ${column.name}`);
};

const keyOf = (table: PgTable): PgColumn => {
  const key = getTableConfig(table).columns.find((column) => column.primary);
  if (!key) throw new Error(`${getTableName(table)} has no single primary key`);
  return key;
};

export function createDisturbance(
  db: Database,
  { person, relationship, markers, athleteIds }: World,
  reader: Person,
  side: Side
) {
  const active = (Object.keys(RELATIONSHIPS) as RelationshipName[])
    .map((name): Relationship & { id: string } => ({
      id: relationship[name],
      ...RELATIONSHIPS[name],
    }))
    .filter((one) => one.status === "Active" && one[side === "coach" ? "coach" : "client"] === reader);

  /** Those in which the reader is or was the client. */
  const received = (Object.keys(RELATIONSHIPS) as RelationshipName[]).filter(
    (name) => RELATIONSHIPS[name].client === reader
  );
  const mayReadFeedback = ({ table, row }: StoredRow) => {
    if (table === "coach_profiles") {
      return received.some((name) => person[RELATIONSHIPS[name].coach] === row.user_id);
    }
    const isReview = table === "weekly_reviews";
    // They must not even learn that the coach began to write.
    if (isReview && row.reviewed_at === null) return false;
    const id = isReview ? row.relationship_id : row.id;
    return received.some((name) => relationship[name] === id);
  };

  /** Whether they may read the row, if they may read its table at all. */
  const mayRead = ({ table, row }: StoredRow, clients: Person[], everyInvite: boolean) => {
    if (side === "feedback") return mayReadFeedback({ table, row });
    const text = JSON.stringify(row);
    const held = markers.filter(({ values }) =>
      values.some((value) => text.includes(value))
    );
    // First, because such a row can also belong to the right relationship, or name
    // something of the client that the coach may read.
    const isEarly = held.some(({ visibility }) => visibility === "beforeStart");
    if (side === "coach" && isEarly) return false;
    if (table === "weekly_reviews") {
      // A week that ended before the start is hidden from both of them.
      if ((row.week_start as string) < addDays(START_DATE, -6)) return false;
      // The client must not even learn that the coach began to write.
      if (side !== "coach" && row.reviewed_at === null) return false;
    }
    if (OF_RELATIONSHIP.includes(table)) {
      return active.some(
        ({ id, client }) => id === row.relationship_id && clients.includes(client!)
      );
    }
    if (side === "athlete" && table !== "coaching_relationships") {
      if (table === "workout_templates") return row.user_id === person[reader];
      const { exerciseId, templateId, coachedTemplateId, formerTemplateId } = athleteIds[reader];
      return table === "exercises"
        ? row.id === exerciseId
        : [templateId, coachedTemplateId, formerTemplateId].includes(row.template_id as string);
    }
    if (side !== "coach") {
      if (table === "daily_checkins" || table === "workout_sessions") {
        return row.user_id === person[reader];
      }
      return table === "coach_profiles"
        ? active.some(({ coach }) => person[coach] === row.user_id)
        : active.some(({ id }) => id === row.id);
    }
    if (table === "coach_profiles") return row.user_id === person[reader];
    if (table === "coaching_relationships") {
      const mine = row.coach_id === person[reader];
      return mine && (everyInvite || clients.some((one) => row.client_id === person[one]));
    }
    if (table === "exercises" && row.user_id === person[reader]) return true;
    // A Discarded workout names a shared template and exercise too. What they may not
    // read decides. The id of a relationship is no such thing: a Coached template names
    // the one it was written in. This is not first: the coach's own notes are private.
    const isHidden = ({ visibility, about }: OwnedMarker) =>
      !about && visibility === "private";
    if (held.some(isHidden)) return false;
    return held.some(
      ({ owner, visibility, about }) =>
        clients.includes(owner) &&
        (visibility === "shared" || visibility === "library") &&
        (about !== "accountId" || table === "users")
    );
  };

  /** `everyInvite`: the answer is about all of the coach's rows, not one client. */
  const split = (rows: StoredRow[], clients: Person[], everyInvite: boolean) =>
    tables.flatMap((table) => {
      const name = getTableName(table);
      const own = rows.filter((row) => row.table === name);
      if (own.length === 0) return [];
      const key = keyOf(table);
      const keys = (some: StoredRow[]) => some.map(({ row }) => row[key.name] as string);
      const readable = own.filter(
        (row) => name in MAY_READ[side] && mayRead(row, clients, everyInvite)
      );
      return {
        table,
        name,
        key,
        readable: keys(readable),
        hidden: keys(own.filter((row) => !readable.includes(row))),
        readableRows: readable,
      };
    });

  /**
   * Changes every column they may not read, one at a time and row by row.
   * Returns those that a constraint kept the same in every row, about which this
   * test therefore says nothing.
   */
  const change = (rows: StoredRow[], clients: Person[], everyInvite: boolean) =>
    db.transaction(async (tx) => {
      const attempt = (table: PgTable, key: PgColumn, column: PgColumn, id: string) =>
        tx
          .transaction((savepoint) =>
            savepoint.execute(
              sql`update ${table} set ${sql.identifier(column.name)} = ${another(column)} where ${eq(key, id)}`
            )
          )
          .then(
            () => true,
            () => false
          );
      const unchanged: string[] = [];
      for (const { table, name, key, readable, hidden } of split(rows, clients, everyInvite)) {
        const { columns, foreignKeys } = getTableConfig(table);
        const fixed = new Set([
          key.name,
          // By name: a key over two columns holds other objects for them.
          ...foreignKeys.flatMap((foreignKey) =>
            foreignKey.reference().columns.map(({ name }) => name)
          ),
        ]);
        for (const column of columns.filter((column) => !fixed.has(column.name))) {
          const listed = MAY_READ[side][name]?.includes(column.name);
          const kinds = { hidden, readable: listed ? [] : readable };
          for (const [kind, ids] of Object.entries(kinds)) {
            let changed = 0;
            for (const id of ids) {
              if (await attempt(table, key, column, id)) changed++;
            }
            if (ids.length > 0 && changed === 0) {
              unchanged.push(`${kind} ${name}.${column.name}`);
            }
          }
        }
      }
      return unchanged;
    });

  /** Deletes every hidden row, which only a count or a list can show. */
  const remove = (rows: StoredRow[], clients: Person[], everyInvite: boolean) =>
    db.transaction(async (tx) => {
      const parts = split(rows, clients, everyInvite);
      // Deleting an account would take the reader's own rows about it along. A row
      // that nothing refers to takes nothing along, so it always goes.
      let needed = JSON.stringify(parts.flatMap(({ readableRows }) => readableRows));
      const left = new Map(parts.map((part) => [part.table, part]));
      while (left.size > 0) {
        const part = [...left.values()].find(({ table }) =>
          [...left.keys()].every(
            (other) =>
              other === table ||
              !getTableConfig(other).foreignKeys.some(
                (key) => key.reference().foreignTable === table
              )
          )
        );
        if (!part) throw new Error("the tables refer to each other in a circle");
        left.delete(part.table);
        const isReferenced = tables.some((other) =>
          getTableConfig(other).foreignKeys.some(
            (key) => key.reference().foreignTable === part.table
          )
        );
        const ids = part.hidden.filter((id) => !isReferenced || !needed.includes(id));
        // What stays needs its own parents: a former coach's template keeps the ended
        // relationship, which keeps that coach.
        const kept = part.hidden.filter((id) => !ids.includes(id));
        needed += JSON.stringify(
          rows.filter(
            ({ table, row }) => table === part.name && kept.includes(row[part.key.name] as string)
          )
        );
        if (ids.length > 0) await tx.delete(part.table).where(inArray(part.key, ids));
      }
    });

  /** Whether an answer about these clients may use the row at all. */
  const isReadable = (row: StoredRow, clients: Person[]) =>
    row.table in MAY_READ[side] && mayRead(row, clients, false);

  return { change, remove, isReadable };
}
