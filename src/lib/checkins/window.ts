import { addDays, localDateIn, weekStartOf } from "@/lib/coaching/weeks";

// Which days someone can write now, and which week a weekly check-in is about. The
// device names the day, because only it knows where the client is. The server checks
// that day against the date in UTC, which is never more than one day away.

/** In `current`, the week that goes on, the week before it is open too. */
const firstOpenWeek = (current: string) => addDays(current, -7);

/** Whether the client's screen still offers the week that starts on `weekStart`. */
export const clientCanChange = (weekStart: string, current: string) =>
  weekStart >= firstOpenWeek(current);

const utcDate = (now: Date) => localDateIn("UTC", now);

/**
 * The first and the last day that the server takes, from any device. The first is the
 * start of last week for a device that is still a day behind.
 */
export const openDays = (now: Date, checkinWeekday: number) => {
  const utc = utcDate(now);
  return {
    from: firstOpenWeek(weekStartOf(addDays(utc, -1), checkinWeekday)),
    to: addDays(utc, 1),
  };
};

export const isDayOpen = (date: string, now: Date, checkinWeekday: number) => {
  const { from, to } = openDays(now, checkinWeekday);
  return from <= date && date <= to;
};

/** Whether it is this date anywhere. Someone without a coach can write no other day. */
export const isTodaySomewhere = (date: string, now: Date) => {
  const utc = utcDate(now);
  return addDays(utc, -1) <= date && date <= addDays(utc, 1);
};

/** Whether a weekly check-in can be written for the week that starts on `weekStart`. */
export const isWeekOpen = (weekStart: string, now: Date, checkinWeekday: number) => {
  const { from, to } = openDays(now, checkinWeekday);
  return (
    weekStartOf(weekStart, checkinWeekday) === weekStart &&
    from <= weekStart &&
    addDays(weekStart, 6) <= to
  );
};

/**
 * The date where the client is: the one of their device, or the one in `timeZone` if
 * the device names a date that it is nowhere, because its clock is wrong.
 */
export const readToday = (device: string, now: Date, timeZone: string) =>
  isTodaySomewhere(device, now) ? device : localDateIn(timeZone, now);

/** The days a screen offers on `today`: this week so far, and last week. All are open. */
export const offeredDays = (today: string, checkinWeekday: number) => ({
  from: firstOpenWeek(weekStartOf(today, checkinWeekday)),
  to: today,
});

/**
 * Whether their screen still offers a week that has begun, so that the client can
 * change it: this week and last week. The server takes last week for a day longer.
 */
export const isOffered = (weekStart: string, today: string, checkinWeekday: number) =>
  weekStart >= offeredDays(today, checkinWeekday).from;

/**
 * The first day of the week that the weekly check-in is about on `today`: the latest
 * one whose last day has come. On the Check-in day that is the week that ended the
 * day before.
 */
export const weekToReport = (today: string, checkinWeekday: number) =>
  weekStartOf(addDays(today, -6), checkinWeekday);

/**
 * That week, after the one before it if a screen still offers that one too. This is so
 * on the last day of a week only: from the Check-in day on, the form is about the week
 * that ended, although the server takes the earlier one for a day longer.
 */
export const weeksToReport = (today: string, checkinWeekday: number) => {
  const latest = weekToReport(today, checkinWeekday);
  const earlier = addDays(latest, -7);
  return earlier < offeredDays(today, checkinWeekday).from ? [latest] : [earlier, latest];
};
