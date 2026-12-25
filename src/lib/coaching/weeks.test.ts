import { describe, expect, it } from "vitest";

import { addDays, firstWeekWith, localDateIn, weekIndexOf, weekStartOf } from "./weeks";

const MONDAY = 1;
const WEDNESDAY = 3;
const SUNDAY = 7;

describe("the first day of a Coaching week", () => {
  // 27 July 2026 is a Monday.
  it.each([
    ["the Check-in day itself", "2026-07-27", MONDAY, "2026-07-27"],
    ["the day after", "2026-07-28", MONDAY, "2026-07-27"],
    ["the last day of a week", "2026-08-02", MONDAY, "2026-07-27"],
    ["the day before, which is in the week before", "2026-07-26", MONDAY, "2026-07-20"],
    ["the next Check-in day", "2026-08-03", MONDAY, "2026-08-03"],
    ["a Sunday that is the Check-in day", "2026-07-26", SUNDAY, "2026-07-26"],
    ["the last day before a Sunday", "2026-08-01", SUNDAY, "2026-07-26"],
    ["a week that crosses a year", "2027-01-01", WEDNESDAY, "2026-12-30"],
    ["a week that crosses a leap day", "2028-03-01", SUNDAY, "2028-02-27"],
    ["the week in which the clocks go forward", "2027-04-03", SUNDAY, "2027-03-28"],
    ["the week in which the clocks go back", "2026-10-31", SUNDAY, "2026-10-25"],
  ])("%s", (_, date, checkinWeekday, start) => {
    expect(weekStartOf(date, checkinWeekday)).toBe(start);
  });

  it("is the Check-in day, at most six days back, for every day and weekday", () => {
    for (let day = 0; day < 400; day++) {
      const date = addDays("2026-07-01", day);
      for (let weekday = 1; weekday <= 7; weekday++) {
        const start = weekStartOf(date, weekday);
        expect(new Date(`${start}T12:00:00Z`).getUTCDay() || 7).toBe(weekday);
        expect(start <= date && addDays(start, 6) >= date, `${date} ${weekday}`).toBe(true);
      }
    }
  });
});

describe("the number of a Coaching week", () => {
  // They start on Monday 27 July 2026, whichever weekday is the Check-in day.
  it.each([
    ["the start date", "2026-07-27", MONDAY, 1],
    ["the last day of the first week", "2026-08-02", MONDAY, 1],
    ["the second week", "2026-08-03", MONDAY, 2],
    ["the day before the start", "2026-07-26", MONDAY, 0],
    ["a first week that began before the start date", "2026-07-27", WEDNESDAY, 1],
    ["the first Check-in day after it", "2026-07-29", WEDNESDAY, 2],
    ["a week that crosses a year", "2027-01-01", SUNDAY, 23],
    ["the week in which the clocks go back", "2026-10-25", MONDAY, 13],
    ["the week after it", "2026-10-26", MONDAY, 14],
  ])("%s", (_, date, checkinWeekday, index) => {
    expect(weekIndexOf(date, "2026-07-27", checkinWeekday)).toBe(index);
  });
});

describe("days later", () => {
  it.each([
    ["2026-07-27", 7, "2026-08-03"],
    ["2026-07-27", -7, "2026-07-20"],
    ["2026-07-27", 0, "2026-07-27"],
    ["2026-12-30", 7, "2027-01-06"],
    ["2028-02-28", 1, "2028-02-29"],
    // Lisbon's clocks change on these nights. A day still counts as one.
    ["2027-03-27", 2, "2027-03-29"],
    ["2026-10-24", 2, "2026-10-26"],
  ])("%s and %i", (date, days, later) => {
    expect(addDays(date, days)).toBe(later);
  });
});

describe("the local date", () => {
  it.each([
    ["00:30 in Lisbon in summer", "Europe/Lisbon", "2026-07-26T23:30:00Z", "2026-07-27"],
    ["23:59 in Lisbon in summer", "Europe/Lisbon", "2026-07-26T22:59:00Z", "2026-07-26"],
    ["00:30 in Lisbon in winter", "Europe/Lisbon", "2026-12-07T00:30:00Z", "2026-12-07"],
    ["before the clocks go forward", "Europe/Lisbon", "2027-03-28T00:59:00Z", "2027-03-28"],
    ["the last hour of that day", "Europe/Lisbon", "2027-03-28T22:59:00Z", "2027-03-28"],
    ["the day after it", "Europe/Lisbon", "2027-03-28T23:00:00Z", "2027-03-29"],
    ["before the clocks go back", "Europe/Lisbon", "2026-10-24T23:00:00Z", "2026-10-25"],
    ["the last hour of that day", "Europe/Lisbon", "2026-10-25T23:59:00Z", "2026-10-25"],
    ["the day after it", "Europe/Lisbon", "2026-10-26T00:00:00Z", "2026-10-26"],
    ["00:30 on a Check-in day", "Europe/Lisbon", "2026-08-02T23:30:00Z", "2026-08-03"],
    ["west of UTC", "America/Sao_Paulo", "2026-07-27T02:30:00Z", "2026-07-26"],
    ["east of UTC", "Asia/Tokyo", "2026-07-26T15:00:00Z", "2026-07-27"],
  ])("%s", (_, timeZone, now, date) => {
    expect(localDateIn(timeZone, new Date(now))).toBe(date);
  });
});

describe("firstWeekWith", () => {
  it("lets through every week that holds the date or comes after it, and no other", () => {
    for (let day = 0; day < 7; day++) {
      const weekStart = addDays("2027-01-25", day);
      const last = addDays(weekStart, 6);
      expect(weekStart >= firstWeekWith(addDays(weekStart, -1))).toBe(true);
      expect(weekStart >= firstWeekWith(last)).toBe(true);
      expect(weekStart >= firstWeekWith(addDays(last, 1))).toBe(false);
    }
  });
});
