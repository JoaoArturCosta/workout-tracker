import { expect, it } from "vitest";

import journal from "../../drizzle/meta/_journal.json";

// Drizzle skips a migration that is older than the last one applied, and still
// prints success. Two branches that each add one can end up in that order.
it("lists each migration as newer than the one before it", () => {
  const times = journal.entries.map(({ when }) => when);
  expect(times).toEqual([...new Set(times)].sort((a, b) => a - b));
});
