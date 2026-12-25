import { describe, expect, it } from "vitest";

import { sinceInstant } from "./since";

const instant = (since: string, timeZone: string) =>
  sinceInstant({ since, timeZone }).toISOString();

describe("the instant at which a start date begins", () => {
  it.each([
    ["west of UTC", "2027-01-04", "America/New_York", "2027-01-04T05:00:00.000Z"],
    ["just west of UTC", "2027-01-04", "Atlantic/Azores", "2027-01-04T01:00:00.000Z"],
    ["on UTC", "2027-01-04", "Europe/Lisbon", "2027-01-04T00:00:00.000Z"],
    ["east of UTC", "2027-01-04", "Asia/Kolkata", "2027-01-03T18:30:00.000Z"],
    ["as far east as it goes", "2027-01-04", "Pacific/Kiritimati", "2027-01-03T10:00:00.000Z"],
  ])("is local midnight %s", (_, since, timeZone, expected) => {
    expect(instant(since, timeZone)).toBe(expected);
  });

  // Clocks change in Lisbon at 01:00, on 28 March and 31 October 2027.
  it.each([
    ["the day the clocks go forward", "2027-03-28", "2027-03-28T00:00:00.000Z"],
    ["the day after", "2027-03-29", "2027-03-28T23:00:00.000Z"],
    ["the day the clocks go back", "2027-10-31", "2027-10-30T23:00:00.000Z"],
    ["the day after that", "2027-11-01", "2027-11-01T00:00:00.000Z"],
  ])("follows daylight saving in Lisbon on %s", (_, since, expected) => {
    expect(instant(since, "Europe/Lisbon")).toBe(expected);
  });

  // In the Azores they change at midnight itself.
  it("is the first moment of a day that has no midnight", () => {
    expect(instant("2027-03-28", "Atlantic/Azores")).toBe("2027-03-28T01:00:00.000Z");
  });
  it("is the first of two midnights", () => {
    expect(instant("2027-10-31", "Atlantic/Azores")).toBe("2027-10-31T00:00:00.000Z");
  });

  it("does not guess", () => {
    expect(() => instant("2027-01-04", "Europe/Atlantis")).toThrow();
    expect(() => instant("soon", "Europe/Lisbon")).toThrow();
  });
});
