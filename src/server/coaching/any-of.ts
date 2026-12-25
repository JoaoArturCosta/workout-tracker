import { or, sql, type SQL } from "drizzle-orm";

/**
 * Any of these. `or()` leaves out what is undefined, and of nothing it is no condition
 * at all, which would read the rows of everyone. Here both of them match no row.
 */
export const anyOf = (conditions: (SQL | undefined)[]): SQL => {
  const none = sql`false`;
  return or(none, ...conditions.map((condition) => condition ?? none)) ?? none;
};
