import { is } from "drizzle-orm";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";

import * as schema from "@/lib/db/schema";

// The access tests find the tables with someone's data by their foreign keys. A
// plain `athlete_id` would hide a table from them, and from the delete of an
// account. List a column here only with the reason why it names no row.
const NAMES_NO_ROW: Record<string, string> = {
  "deleted_accounts.user_id": "of an account that is gone, so that a backup can lose it again",
  "operation_receipts.operation_id": "the browser's own id for one command",
  "readiness_attempts.nonce": "random, proves that a push arrived",
  "rest_periods.token": "random, proves that an alert is for the current rest",
};

describe("uuid columns", () => {
  it("are the row's own id, a foreign key, or listed with a reason", () => {
    const unexplained = Object.values(schema)
      .filter((value) => is(value, PgTable))
      .flatMap((table) => {
        const { name, columns, foreignKeys } = getTableConfig(table);
        // By name: a key over two columns holds other objects for them.
        const references = foreignKeys.flatMap((key) =>
          key.reference().columns.map(({ name }) => name)
        );
        return columns
          .filter((column) => column.getSQLType() === "uuid")
          .filter((column) => !(column.primary && column.name === "id"))
          .filter((column) => !references.includes(column.name))
          .map((column) => `${name}.${column.name}`);
      });
    expect(unexplained.sort()).toEqual(Object.keys(NAMES_NO_ROW).sort());
  });
});
