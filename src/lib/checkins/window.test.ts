import { describe, expect, it } from "vitest";

import { addDays, localDateIn, weekStartOf } from "@/lib/coaching/weeks";
import {
  clientCanChange,
  isDayOpen,
  isOffered,
  isTodaySomewhere,
  isWeekOpen,
  offeredDays,
  openDays,
  readToday,
  weeksToReport,
  weekToReport,
} from "./window";

const MONDAY = 1;
const WEDNESDAY = 3;
const THURSDAY = 4;
const SUNDAY = 7;

describe("the week a weekly check-in is about", () => {
  it.each([
    // The week of Monday 27 July 2026 ends on Sunday 2 August.
    ["the day before the last", MONDAY, "2026-08-01", "2026-07-20"],
    ["the last day of a week", MONDAY, "2026-08-02", "2026-07-27"],
    ["the Check-in day", MONDAY, "2026-08-03", "2026-07-27"],
    ["the day after it", MONDAY, "2026-08-04", "2026-07-27"],
    ["the next last day", MONDAY, "2026-08-09", "2026-08-03"],
    ["a Wednesday that is the Check-in day", WEDNESDAY, "2026-08-05", "2026-07-29"],
    ["the Tuesday before it", WEDNESDAY, "2026-08-04", "2026-07-29"],
    ["the Monday before it", WEDNESDAY, "2026-08-03", "2026-07-22"],
    ["a Sunday that is the Check-in day", SUNDAY, "2026-08-02", "2026-07-26"],
    ["the last day of a week that crosses the year", THURSDAY, "2027-01-06", "2026-12-31"],
    ["31 December, when the week begins on it", THURSDAY, "2026-12-31", "2026-12-24"],
    ["1 January, in a week that began on Monday", MONDAY, "2027-01-01", "2026-12-21"],
    ["a leap day", SUNDAY, "2028-02-29", "2028-02-20"],
    ["the Sunday the clocks go forward", MONDAY, "2027-03-28", "2027-03-22"],
    ["the Check-in day after it", MONDAY, "2027-03-29", "2027-03-22"],
    ["the Sunday the clocks go back", MONDAY, "2026-10-25", "2026-10-19"],
    ["the Check-in day after it", MONDAY, "2026-10-26", "2026-10-19"],
  ])("on %s", (_, checkinWeekday, today, week) => {
    expect(weekToReport(today, checkinWeekday)).toBe(week);
  });

  it("is the week that ended the day before, on every Check-in day", () => {
    for (let day = 0; day < 800; day++) {
      const today = addDays("2026-01-01", day);
      for (let weekday = 1; weekday <= 7; weekday++) {
        const week = weekToReport(today, weekday);
        const last = addDays(week, 6);
        expect(weekStartOf(week, weekday)).toBe(week);
        expect(last <= today && today < addDays(last, 7), `${today} ${weekday}`).toBe(true);
        if (weekStartOf(today, weekday) === today) expect(last).toBe(addDays(today, -1));
      }
    }
  });

  it.each([
    ["the last day of a week", "2026-08-02", ["2026-07-20", "2026-07-27"]],
    // Its form is about the week that ended yesterday, sent the one before or not.
    ["the Check-in day", "2026-08-03", ["2026-07-27"]],
    ["the day after it", "2026-08-04", ["2026-07-27"]],
    ["the day before the last", "2026-08-08", ["2026-07-27"]],
  ])("can still be the one before it only on the last day: %s", (_, today, weeks) => {
    expect(weeksToReport(today, MONDAY)).toEqual(weeks);
  });
});

describe("the open days", () => {
  it.each([
    // Name, now, zone of the device, its date, the week it reports.
    ["00:30 on a Check-in day in Lisbon, in summer", "2026-08-02T23:30:00Z", "Europe/Lisbon", "2026-08-03", "2026-07-27"],
    ["23:30 the evening before", "2026-08-02T22:30:00Z", "Europe/Lisbon", "2026-08-02", "2026-07-27"],
    ["00:30 on a Check-in day in Lisbon, in winter", "2026-12-07T00:30:00Z", "Europe/Lisbon", "2026-12-07", "2026-11-30"],
    ["the night the clocks go forward", "2027-03-28T01:30:00Z", "Europe/Lisbon", "2027-03-28", "2027-03-22"],
    ["00:30 after that night, a Check-in day", "2027-03-28T23:30:00Z", "Europe/Lisbon", "2027-03-29", "2027-03-22"],
    ["the hour that comes twice", "2026-10-25T01:30:00Z", "Europe/Lisbon", "2026-10-25", "2026-10-19"],
    ["00:30 after that night, a Check-in day", "2026-10-26T00:30:00Z", "Europe/Lisbon", "2026-10-26", "2026-10-19"],
    ["a client in São Paulo, where Sunday goes on", "2026-08-03T02:00:00Z", "America/Sao_Paulo", "2026-08-02", "2026-07-27"],
    ["a client in Tokyo, where Monday has begun", "2026-08-02T15:30:00Z", "Asia/Tokyo", "2026-08-03", "2026-07-27"],
    ["a client on Kiritimati, 14 hours ahead", "2026-08-02T10:30:00Z", "Pacific/Kiritimati", "2026-08-03", "2026-07-27"],
    ["a client in Pago Pago, 11 hours behind", "2026-08-03T10:30:00Z", "Pacific/Pago_Pago", "2026-08-02", "2026-07-27"],
  ])("%s", (_, at, timeZone, date, report) => {
    const now = new Date(at);
    const today = localDateIn(timeZone, now);
    expect(today).toBe(date);
    // The relationship began in Lisbon, wherever the device is now.
    expect(readToday(today, now, "Europe/Lisbon")).toBe(today);
    expect(weekToReport(today, MONDAY)).toBe(report);
    expect(isWeekOpen(report, now, MONDAY)).toBe(true);
    expect(isDayOpen(today, now, MONDAY)).toBe(true);
  });

  it("hold every day and week a screen offers, in every zone, at every hour and weekday", () => {
    const zones = Intl.supportedValuesOf("timeZone");
    expect(zones.length).toBeGreaterThan(400);
    const wrong: string[] = [];
    for (let hour = 0; hour < 24 * 9; hour++) {
      const now = new Date(Date.parse("2026-10-20T00:30:00Z") + hour * 3_600_000);
      for (const today of new Set(zones.map((zone) => localDateIn(zone, now)))) {
        for (let weekday = 1; weekday <= 7; weekday++) {
          const { from, to } = offeredDays(today, weekday);
          const open =
            readToday(today, now, "Europe/Lisbon") === today &&
            [from, to].every((day) => isDayOpen(day, now, weekday)) &&
            weeksToReport(today, weekday).every((week) => isWeekOpen(week, now, weekday));
          if (!open) wrong.push(`${now.toISOString()} ${today} ${weekday}`);
        }
      }
    }
    expect(wrong).toEqual([]);
  }, 60_000);

  it("end one day after the server's date and begin with last week", () => {
    const now = new Date("2026-08-05T12:00:00Z");
    expect(openDays(now, MONDAY)).toEqual({ from: "2026-07-27", to: "2026-08-06" });
    expect(isDayOpen("2026-08-06", now, MONDAY)).toBe(true);
    expect(isDayOpen("2026-08-07", now, MONDAY)).toBe(false);
    expect(isDayOpen("2026-07-27", now, MONDAY)).toBe(true);
    expect(isDayOpen("2026-07-26", now, MONDAY)).toBe(false);
    expect(openDays(now, WEDNESDAY).from).toBe("2026-07-22");
    // On the Check-in day itself a device can still be in the week before.
    expect(openDays(new Date("2026-08-03T12:00:00Z"), MONDAY).from).toBe("2026-07-20");
  });

  // On Kiritimati it is 14 hours later than in UTC, and in Pago Pago 11 hours earlier.
  it("without a coach are the dates it is now, anywhere", () => {
    const dates = ["2026-06-30", "2026-07-01", "2026-07-02", "2026-07-03", "2026-07-04"];
    for (const hour of ["00", "12", "23"]) {
      const now = new Date(`2026-07-02T${hour}:30:00Z`);
      expect(dates.filter((date) => isTodaySomewhere(date, now))).toEqual(dates.slice(1, 4));
      for (const zone of ["Pacific/Kiritimati", "Pacific/Pago_Pago"]) {
        expect(isTodaySomewhere(localDateIn(zone, now), now)).toBe(true);
      }
    }
    // Neither the end of a month nor the end of a year is special.
    expect(isTodaySomewhere("2027-01-01", new Date("2026-12-31T12:00:00Z"))).toBe(true);
    expect(isTodaySomewhere("2028-02-28", new Date("2028-03-01T12:00:00Z"))).toBe(false);
  });

  it("are offered up to today, from the first day of last week", () => {
    expect(offeredDays("2026-08-02", MONDAY)).toEqual({ from: "2026-07-20", to: "2026-08-02" });
    expect(offeredDays("2026-08-03", MONDAY)).toEqual({ from: "2026-07-27", to: "2026-08-03" });
    expect(offeredDays("2027-01-01", THURSDAY)).toEqual({ from: "2026-12-24", to: "2027-01-01" });
  });

  it("are of this week and last week, up to the last day of this one", () => {
    const offered = (today: string) =>
      ["2026-07-20", "2026-07-27", "2026-08-03"].filter((week) => isOffered(week, today, MONDAY));
    expect(offered("2026-08-03")).toEqual(["2026-07-27", "2026-08-03"]);
    expect(offered("2026-08-09")).toEqual(["2026-07-27", "2026-08-03"]);
    // The server still takes a day of the week before, and no screen asks for it.
    expect(offered("2026-08-10")).toEqual(["2026-08-03"]);
  });

  it("take no weekly check-in for a week that is not over, or no week at all", () => {
    const now = new Date("2026-08-05T12:00:00Z");
    expect(isWeekOpen("2026-07-27", now, MONDAY)).toBe(true);
    expect(isWeekOpen("2026-08-03", now, MONDAY)).toBe(false);
    expect(isWeekOpen("2026-07-28", now, MONDAY)).toBe(false);
    expect(isWeekOpen("2026-07-20", now, MONDAY)).toBe(false);
  });
});

it.each([
  ["a day behind", "2026-08-02", "2026-08-02"],
  ["the same", "2026-08-03", "2026-08-03"],
  ["a day ahead", "2026-08-04", "2026-08-04"],
  // No zone is that far from UTC. It is 00:30 on 4 August in Lisbon.
  ["two days behind, so its clock is wrong", "2026-08-01", "2026-08-04"],
  ["two days ahead, so its clock is wrong", "2026-08-05", "2026-08-04"],
])("believes the date of a device that is %s", (_, device, today) => {
  const now = new Date("2026-08-03T23:30:00Z");
  expect(readToday(device, now, "Europe/Lisbon")).toBe(today);
});

describe("clientCanChange", () => {
  it("is true for the weeks that the client's screen offers, whatever their Check-in day", () => {
    for (let checkinWeekday = 1; checkinWeekday <= 7; checkinWeekday++) {
      for (let day = 0; day < 7; day++) {
        const today = addDays("2027-02-01", day);
        const { from } = offeredDays(today, checkinWeekday);
        const current = weekStartOf(today, checkinWeekday);
        const weeks = [0, 1, 2, 3].map((back) => addDays(current, -7 * back));
        expect(weeks.map((week) => clientCanChange(week, current))).toEqual(
          weeks.map((week) => week >= from)
        );
        expect(weeks.filter((week) => clientCanChange(week, current))).toHaveLength(2);
      }
    }
  });
});
