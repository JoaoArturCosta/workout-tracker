import { describe, expect, it } from "vitest";

import { formatDate, formatDecimal, formatTime, parseDecimal } from "./format";
import { LOCALES } from "./locale";

describe("parseDecimal", () => {
  it.each([
    ["78,5", 78.5],
    ["78.5", 78.5],
    ["78", 78],
    ["78,", 78],
    [",5", 0.5],
    [".25", 0.25],
    [" 78,50 ", 78.5],
    ["0", 0],
  ])("reads %j as %d", (text, value) => {
    expect(parseDecimal(text)).toBe(value);
  });

  it.each([
    "78,5,1",
    "1.234,5",
    // Ten thousand in one country, ten in another.
    "10,000",
    "10.000",
    "78,555",
    "",
    " ",
    ",",
    "-5",
    "+5",
    "1e3",
    "7 8",
    "78kg",
  ])("refuses %j", (text) => {
    expect(parseDecimal(text)).toBeNull();
  });
});

describe("formatDecimal", () => {
  it.each([
    ["en", "80.50", "80.50"],
    ["pt-PT", "80.50", "80,50"],
    ["pt-PT", 78.5, "78,5"],
    ["pt-PT", 80, "80"],
    // No separator for thousands: the parser would not take it back.
    ["en", 12345.5, "12345.5"],
    ["pt-PT", 12345.5, "12345,5"],
    ["en", 0.1 + 0.2, "0.3"],
  ] as const)("in %s writes %j as %s", (locale, value, text) => {
    expect(formatDecimal(locale, value)).toBe(text);
  });

  it.each(LOCALES)("writes what the parser reads back in %s", (locale) => {
    for (const value of [0, 0.01, 0.5, 78.5, 80.25, 999.99, 12345.5]) {
      expect(parseDecimal(formatDecimal(locale, value))).toBe(value);
    }
  });
});

describe("formatDate", () => {
  const lateInDecember = new Date("2026-12-01T00:30:00.000Z");
  it.each([
    ["en", "UTC", "Dec 1, 2026"],
    ["pt-PT", "UTC", "01/12/2026"],
    // The same moment is still the day before in the Azores.
    ["en", "Atlantic/Azores", "Nov 30, 2026"],
  ] as const)("in %s and %s writes %s", (locale, timeZone, text) => {
    expect(formatDate(locale, lateInDecember, timeZone)).toBe(text);
  });
});

describe("formatTime", () => {
  const moment = new Date("2026-12-01T17:05:09.000Z");
  it.each([
    ["en", /^5:05:09\sPM$/],
    ["pt-PT", /^17:05:09$/],
  ] as const)("in %s writes %s", (locale, text) => {
    expect(formatTime(locale, moment, "UTC")).toMatch(text);
  });
});
