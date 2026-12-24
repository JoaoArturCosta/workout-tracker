import { expect, it } from "vitest";

import { nextTargets, targetsInForce } from "./targets";

const row = (effectiveFrom: string) => ({ effectiveFrom });
const rows = [row("2026-08-03"), row("2026-07-20"), row("2026-08-17")];

it.each([
  ["before the first row", "2026-07-19", null],
  ["on the day a row starts", "2026-07-20", "2026-07-20"],
  ["in a week without a row of its own", "2026-07-27", "2026-07-20"],
  ["on the last day before the next row", "2026-08-02", "2026-07-20"],
  ["on the day the next row starts", "2026-08-03", "2026-08-03"],
  ["long after the last row", "2027-08-03", "2026-08-17"],
])("finds the targets in force %s", (_, date, from) => {
  expect(targetsInForce(rows, date)?.effectiveFrom ?? null).toBe(from);
  expect(targetsInForce([...rows].reverse(), date)?.effectiveFrom ?? null).toBe(from);
  expect(targetsInForce([], date)).toBeNull();
});

it.each([
  ["on the first day of next week", "2026-08-03", "2026-08-03"],
  // A row that was dated before the Check-in day moved. It takes effect next week.
  ["between the two first days", "2026-07-29", "2026-07-29"],
  ["on the first day of this week, so it is in force now", "2026-07-27", null],
  ["after next week began", "2026-08-04", null],
])("finds what changes next week in a row %s", (_, from, found) => {
  const weeks = { current: "2026-07-27", next: "2026-08-03" };
  expect(nextTargets([row("2026-07-20"), row(from)], weeks)?.effectiveFrom ?? null).toBe(found);
});

it("takes the latest of two rows that both start before next week", () => {
  const weeks = { current: "2026-07-27", next: "2026-08-03" };
  const both = [row("2026-07-29"), row("2026-08-03")];
  expect(nextTargets(both, weeks)).toEqual(row("2026-08-03"));
});
