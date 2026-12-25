import { eq, getTableName, inArray, sql, type SQL } from "drizzle-orm";
import { getTableConfig, type PgColumn, type PgTable } from "drizzle-orm/pg-core";

import type { Database } from "@/lib/db";
import { tables, type StoredRow } from "./harness";
import type { Person, World } from "./world";

// Changes everything a coach may not read. An answer that then differs came from
// something the coach may not read, also when it is a count, a total or a column
// that no marker covers.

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
  ],
  users: ["id", "name", "email"],
};

const DAY = sql.raw("interval '1 day'");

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
  if (type.startsWith("timestamp")) return sql`coalesce(${old}, now()) - ${DAY}`;
  if (type === "date") return sql`(coalesce(${old}, current_date) - ${DAY})::date`;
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
  { person, markers }: World,
  coach: Person
) {
  /** Whether this coach may read the row, if it may read its table at all. */
  const mayRead = ({ table, row }: StoredRow, clients: Person[], everyInvite: boolean) => {
    if (table === "coach_profiles") return row.user_id === person[coach];
    if (table === "coaching_relationships") {
      const mine = row.coach_id === person[coach];
      return mine && (everyInvite || clients.some((one) => row.client_id === person[one]));
    }
    const text = JSON.stringify(row);
    return markers.some(
      ({ owner, visibility, about, values }) =>
        clients.includes(owner) &&
        (visibility === "shared" || visibility === "library") &&
        (about !== "accountId" || table === "users") &&
        values.some((value) => text.includes(value))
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
        (row) => name in COACH_MAY_READ && mayRead(row, clients, everyInvite)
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
   * Changes every column the coach may not read, one at a time and row by row.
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
          key,
          ...foreignKeys.flatMap((foreignKey) => foreignKey.reference().columns),
        ]);
        for (const column of columns.filter((column) => !fixed.has(column))) {
          const listed = COACH_MAY_READ[name]?.includes(column.name);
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
      // Deleting an account would take the coach's own rows about it along.
      const needed = JSON.stringify(parts.flatMap(({ readableRows }) => readableRows));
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
        const ids = part.hidden.filter((id) => !needed.includes(id));
        if (ids.length > 0) await tx.delete(part.table).where(inArray(part.key, ids));
      }
    });

  return { change, remove };
}
