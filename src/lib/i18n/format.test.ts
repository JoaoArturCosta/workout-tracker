import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  formatDate,
  formatDayName,
  formatDecimal,
  formatDayAndMonth,
  formatHourAndMinute,
  formatPlainDate,
  formatPlainRange,
  formatTime,
  parseDecimal,
  parseInteger,
  plainDateOf,
  shortWeekdayName,
  weekdayName,
} from "./format";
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

  // Postgres would round what its column cannot keep.
  it.each([
    ["7,25", null],
    ["7,5", 7.5],
    ["7,", 7],
    ["7", 7],
    [",5", 0.5],
  ])("with one decimal reads %j as %j", (text, value) => {
    expect(parseDecimal(text, 1)).toBe(value);
  });
});

describe("parseInteger", () => {
  it.each([
    ["8000", 8000],
    [" 0 ", 0],
    // Ten thousand to a Portuguese coach, ten to an English one.
    ["10.000", null],
    ["10,000", null],
    ["10 000", null],
    ["7,5", null],
    [".5", null],
    ["-5", null],
    ["1e3", null],
    ["", null],
  ])("reads %j as %j", (text, value) => {
    expect(parseInteger(text)).toBe(value);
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

describe("formatHourAndMinute", () => {
  it.each([
    ["en", /^5:05\sPM$/],
    ["pt-PT", /^17:05$/],
  ] as const)("in %s writes %s", (locale, text) => {
    expect(formatHourAndMinute(locale, new Date("2026-12-01T17:05:09.000Z"), "UTC")).toMatch(text);
  });
});

describe.each(["Atlantic/Azores", "Europe/Lisbon", "Pacific/Kiritimati"])(
  "a plain date on a device in %s",
  (zone) => {
    beforeEach(() => {
      vi.stubEnv("TZ", zone);
      expect(new Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(zone);
    });
    afterEach(() => {
      vi.unstubAllEnvs();
    });

    it("keeps its day", () => {
      expect(formatPlainDate("en", "2027-01-04")).toBe("Jan 4, 2027");
      expect(formatPlainDate("pt-PT", "2027-01-04")).toBe("04/01/2027");
      expect(formatPlainDate("en", "2026-07-01")).toBe("Jul 1, 2026");
    });

    it("leaves out the year where the page shows it already", () => {
      expect(formatDayAndMonth("en", "2027-01-04")).toBe("Jan 4");
      expect(formatDayAndMonth("pt-PT", "2027-01-04")).toBe("4/01");
    });

    it("is the day on the device from its first minute to its last", () => {
      expect(plainDateOf(new Date(2027, 0, 4, 0, 1))).toBe("2027-01-04");
      expect(plainDateOf(new Date(2027, 0, 4, 23, 59))).toBe("2027-01-04");
      // Lisbon and the Azores are an hour later in summer.
      expect(plainDateOf(new Date(2026, 6, 1, 0, 1))).toBe("2026-07-01");
      expect(plainDateOf(new Date(2026, 6, 1, 23, 59))).toBe("2026-07-01");
    });

    it("names the weekdays from Monday", () => {
      expect(weekdayName("en", 1)).toBe("Monday");
      expect(weekdayName("en", 7)).toBe("Sunday");
      expect(weekdayName("pt-PT", 1)).toBe("segunda-feira");
      expect(weekdayName("pt-PT", 6)).toBe("sábado");
    });
  }
);

describe("the days of a week", () => {
  // Some browsers put thin spaces around the dash.
  const plain = (text: string) => text.replace(/\s/g, " ");

  it.each([
    ["en", "Feb 1 – 7, 2027", "Wednesday, February 3", "Wed"],
    ["pt-PT", "01/02/2027 – 07/02/2027", "quarta-feira, 3 de fevereiro", "qua"],
  ] as const)("are named in %s, wherever the device is", (locale, range, day, short) => {
    vi.stubEnv("TZ", "America/Los_Angeles");
    expect(plain(formatPlainRange(locale, "2027-02-01", "2027-02-07"))).toBe(range);
    expect(formatDayName(locale, "2027-02-03")).toBe(day);
    expect(shortWeekdayName(locale, 3)).toBe(short);
    vi.unstubAllEnvs();
  });
});
