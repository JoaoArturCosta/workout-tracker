import type { Pool } from "pg";

// What a deletion did, read from Postgres itself and not from the code that deletes. A
// table that is added later is in all of it.

type Row = Record<string, unknown>;
/** Every row of every table, by its primary key. */
export type Snapshot = Map<string, Map<string, Row>>;

const quoted = (name: string) => `"${name}"`;

const tablesOf = async (pool: Pool) => {
  const { rows } = await pool.query<{ name: string; key: string[] }>(
    `select c.relname as name, array_agg(a.attname::text order by a.attnum) as key
      from pg_class c
      join pg_index i on i.indrelid = c.oid and i.indisprimary
      join pg_attribute a on a.attrelid = c.oid and a.attnum = any(i.indkey)
      where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
      group by c.relname order by c.relname`
  );
  return rows;
};

export const snapshot = async (pool: Pool): Promise<Snapshot> => {
  const all: Snapshot = new Map();
  for (const { name, key } of await tablesOf(pool)) {
    const { rows } = await pool.query<{ row: Row }>(
      `select to_jsonb(t) as row from ${quoted(name)} t`
    );
    const keyOf = (row: Row) => key.map((column) => String(row[column])).join("|");
    all.set(name, new Map(rows.map(({ row }) => [keyOf(row), row])));
  }
  return all;
};

const names = (all: Snapshot) =>
  [...all].flatMap(([table, rows]) => [...rows.keys()].map((key) => `${table} ${key}`));

/** Every row that is not the same in both, as "table key". */
export const compare = (before: Snapshot, after: Snapshot) => {
  const [old, now] = [new Set(names(before)), new Set(names(after))];
  const row = (all: Snapshot, name: string) => {
    const at = name.indexOf(" ");
    return all.get(name.slice(0, at))?.get(name.slice(at + 1));
  };
  return {
    removed: [...old].filter((name) => !now.has(name)).sort(),
    added: [...now].filter((name) => !old.has(name)).sort(),
    changed: [...old]
      .filter((name) => now.has(name))
      .map((name) => ({ name, from: row(before, name)!, to: row(after, name)! }))
      .filter(({ from, to }) => JSON.stringify(from) !== JSON.stringify(to)),
  };
};

/**
 * Every row that leads to this user through a key, whatever the key does when the user
 * goes. That someone else's row uses an exercise of theirs, or that they ended a
 * relationship, does not make it their row.
 */
export const rowsOf = async (pool: Pool, all: Snapshot, userId: string) => {
  const { rows: keys } = await pool.query<Record<"child" | "column" | "parent", string>>(
    `select child.relname as child, a.attname as "column", parent.relname as parent
      from pg_constraint c
      join pg_class child on child.oid = c.conrelid
      join pg_class parent on parent.oid = c.confrelid
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
      where c.contype = 'f' and c.connamespace = 'public'::regnamespace
        and parent.relname <> 'exercises' and a.attname <> 'ended_by'`
  );
  const own = new Map([["users", new Set([userId])]]);
  for (let size = -1, now = 0; size !== now; ) {
    size = now;
    for (const { child, column, parent } of keys) {
      const found = own.get(child) ?? new Set<string>();
      for (const [key, row] of all.get(child)!) {
        if (own.get(parent)?.has(String(row[column]))) found.add(key);
      }
      own.set(child, found);
    }
    now = [...own.values()].reduce((sum, { size }) => sum + size, 0);
  }
  return [...own].flatMap(([table, found]) => [...found].map((key) => `${table} ${key}`)).sort();
};

/** Looks for these texts in every column of every table. */
export const columnsWith = async (pool: Pool, texts: string[]) => {
  const { rows: columns } = await pool.query<Record<"table" | "column", string>>(
    `select table_name as "table", column_name as "column"
      from information_schema.columns where table_schema = 'public'`
  );
  const found: string[] = [];
  for (const { table, column } of columns) {
    const { rows } = await pool.query<{ text: string }>(
      `select distinct text from ${quoted(table)} t, unnest($1::text[]) text
        where position(text in t.${quoted(column)}::text) > 0`,
      [texts]
    );
    found.push(...rows.map(({ text }) => `${table}.${column}: ${text}`));
  }
  return found;
};
