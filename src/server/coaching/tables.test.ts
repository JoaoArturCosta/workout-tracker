import { is } from "drizzle-orm";
import { getTableConfig, PgTable, type ForeignKey } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";

import * as schema from "@/lib/db/schema";

// The access tests and the deletion of an account both find someone's rows by the foreign
// keys. A new table fails here until its keys take its rows along, or someone wrote down
// why they need not. Neither test sees a name or an email address in a column with another
// name: ADR 0019 says where those may stand.

const tables = Object.values(schema)
  .filter((value) => is(value, PgTable))
  .map((table) => getTableConfig(table));

/** By name: a key over two columns holds other objects for them. */
const columnsOf = (key: ForeignKey) => key.reference().columns.map(({ name }) => name);

/** Keys that do not cascade, each with why nothing of a deleted person stays behind it. */
const DOES_NOT_CASCADE: Record<string, string> = {
  "exercises.user_id": "the deletion removes the unused ones, and the others serve other people",
  "template_exercises.exercise_id": "a use of an exercise. The row goes with its template",
  "session_exercises.exercise_id": "a use of an exercise. The row goes with its workout",
  "session_exercises.template_exercise_id": "the row goes with its workout",
  "workout_sessions.controller_device_id": "the row goes with its user",
  "rest_periods.completed_set_id": "the row goes with its workout",
  "rest_periods.current_set_id": "the row goes with its workout",
  "readiness_attempts.subscription_id": "the row goes with its device",
  "delivery_events.subscription_id": "the row goes with its rest or its readiness test",
  "coach_profiles.user_id": "stops a deletion that forgot the clients of a coach",
  "coaching_relationships.coach_id": "stops a deletion that forgot the clients of a coach",
  "coaching_relationships.ended_by": "the row goes with its client",
  "coaching_consents.ended_by": "the row goes with its relationship",
  "workout_templates.coach_relationship_id+user_id": "the row goes with its user",
};

// List a column here only with the reason why it names no row, or no person.
const HAS_NO_KEY: Record<string, string> = {
  "accounts.provider_account_id": "Google's id. The row goes with its user",
  "deleted_accounts.user_id": "of an account that is gone, so that a backup can lose it again",
  "delivery_events.detail": "an answer of the push service, or a time",
  "delivery_events.provider_message_id": "the push service's own id for a message",
  "operation_receipts.operation_id": "the browser's own id for one command",
  "operation_receipts.result": "the answer to a command. The row goes with its workout",
  "readiness_attempts.nonce": "random, proves that a push arrived",
  "rest_periods.qstash_message_id": "QStash's own id for a message",
  "rest_periods.token": "random, proves that an alert is for the current rest",
  "users.email": "the row is the person",
  "users.email_verified": "a time",
  "verification_tokens.identifier": "an email address. The deletion removes it by its text",
  "workout_devices.device_id": "the browser's own id. The row goes with its user",
};

describe("the foreign keys", () => {
  it("take the rows of a deleted user along, or are listed with a reason", () => {
    const owned = new Set(["users"]);
    for (let size = 0; size < owned.size; ) {
      size = owned.size;
      for (const { name, foreignKeys } of tables) {
        const names = (key: ForeignKey) =>
          getTableConfig(key.reference().foreignTable).name;
        if (foreignKeys.some((key) => owned.has(names(key)))) owned.add(name);
      }
    }
    const others = tables
      .filter(({ name }) => owned.has(name))
      .flatMap(({ name, foreignKeys }) =>
        foreignKeys
          .filter(({ onDelete }) => onDelete !== "cascade")
          .map((key) => `${name}.${columnsOf(key).join("+")}`)
      );
    expect(others.sort()).toEqual(Object.keys(DOES_NOT_CASCADE).sort());
  });
});

describe("a column that could name a person or a row", () => {
  it("is the row's own id, a foreign key, or listed with a reason", () => {
    const unexplained = tables.flatMap(({ name, columns, foreignKeys }) => {
      const references = foreignKeys.flatMap(columnsOf);
      return columns
        .filter(
          (column) =>
            /^(uuid|jsonb?)$/.test(column.getSQLType()) ||
            /(^|_)(id|by|identifier)$|email/.test(column.name)
        )
        .filter((column) => !(column.primary && column.name === "id"))
        .filter((column) => !references.includes(column.name))
        .map((column) => `${name}.${column.name}`);
    });
    expect(unexplained.sort()).toEqual(Object.keys(HAS_NO_KEY).sort());
  });
});
