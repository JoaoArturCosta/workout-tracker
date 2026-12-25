// A Coaching week starts on the Check-in day. Dates are "2026-07-27", without a
// time, so a clock change never makes a day shorter or longer.

const DAY = 86_400_000;
const parse = (date: string) => Date.parse(`${date}T00:00:00Z`);

export const addDays = (date: string, days: number) =>
  new Date(parse(date) + days * DAY).toISOString().slice(0, 10);

/** The date at `now` on a calendar in `timeZone`. */
export function localDateIn(timeZone: string, now: Date): string {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone,
    calendar: "gregory",
    numberingSystem: "latn",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const get = (type: string) => parts.find((part) => part.type === type)?.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** The weekday of `date`: 1 is Monday and 7 is Sunday. */
export const weekdayOf = (date: string) => new Date(parse(date)).getUTCDay() || 7;

/** The latest Check-in day on or before `date`. `checkinWeekday`: 1 is Monday. */
export const weekStartOf = (date: string, checkinWeekday: number) =>
  addDays(date, -((weekdayOf(date) - checkinWeekday + 7) % 7));

/**
 * The earliest day on which a week can start and still hold `date`. A week that starts
 * on it or later is one that the coaching covers, if `date` is its start.
 */
export const firstWeekWith = (date: string) => addDays(date, -6);

/** The number of the week that holds `date`. The week of the start date is the first. */
export const weekIndexOf = (date: string, startDate: string, checkinWeekday: number) =>
  (parse(weekStartOf(date, checkinWeekday)) - parse(weekStartOf(startDate, checkinWeekday))) /
    (7 * DAY) +
  1;
