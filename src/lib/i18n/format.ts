import { DAY_LIMITS } from "@/lib/coaching/limits";
import type { Locale } from "./locale";

/**
 * Reads what a person typed, with a comma or a point. Null for anything else,
 * blank included, and for more decimals than are kept. That is two at most,
 * because "10,000" is ten thousand to some and ten to others.
 */
export function parseDecimal(text: string, decimals: 0 | 1 | 2 = 2): number | null {
  const trimmed = text.trim();
  if (!/^(?:\d+(?:[.,]\d{0,2})?|[.,]\d{1,2})$/.test(trimmed)) return null;
  const [whole, fraction = ""] = trimmed.split(/[.,]/);
  return fraction.length > decimals ? null : Number(`${whole}.${fraction}`);
}

/** The same for a whole number, such as a count of steps. */
export const parseInteger = (text: string) => parseDecimal(text, 0);

const MAX_DECIMALS = 3;

/** Keeps the decimals it is given: "80.50" is not shortened to 80,5. */
export function formatDecimal(locale: Locale, value: number | string): string {
  const decimals = String(value).split(".")[1]?.length ?? 0;
  return new Intl.NumberFormat(locale, {
    useGrouping: false,
    minimumFractionDigits: decimals > MAX_DECIMALS ? 0 : decimals,
    maximumFractionDigits: MAX_DECIMALS,
  }).format(Number(value));
}

/** The average weight of a week. With both decimals, so that they line up. */
export const formatWeightAverage = (locale: Locale, average: number) =>
  formatDecimal(locale, average.toFixed(DAY_LIMITS.weightKg.decimals));

/** With its sign, unless it is zero. `decimals` is how many the two values have. */
export function formatDifference(locale: Locale, value: number, decimals: number): string {
  return new Intl.NumberFormat(locale, {
    useGrouping: false,
    maximumFractionDigits: decimals,
    signDisplay: "exceptZero",
  }).format(value);
}

/**
 * The day of a moment, in the time zone of the device unless one is given.
 * Takes no text: "2026-12-01" would show the day before in the Azores.
 */
export function formatDate(
  locale: Locale,
  value: Date,
  timeZone?: string
): string {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeZone,
  }).format(value);
}

/** The time of day of a moment, to the second. */
export function formatTime(
  locale: Locale,
  value: Date,
  timeZone?: string
): string {
  return new Intl.DateTimeFormat(locale, {
    timeStyle: "medium",
    timeZone,
  }).format(value);
}

/** The same without the seconds. */
export function formatHourAndMinute(
  locale: Locale,
  value: Date,
  timeZone?: string
): string {
  return new Intl.DateTimeFormat(locale, {
    timeStyle: "short",
    timeZone,
  }).format(value);
}

/** Shows a day such as "2027-01-04", which is the same day on every device. */
export function formatPlainDate(locale: Locale, day: string): string {
  return formatDate(locale, new Date(`${day}T00:00:00Z`), "UTC");
}

/** The same for the days from `from` to `to`, both included. */
export function formatPlainRange(locale: Locale, from: string, to: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).formatRange(
    new Date(`${from}T00:00:00Z`),
    new Date(`${to}T00:00:00Z`)
  );
}

/** The day without the year, for where there is little room. */
export function formatDayAndMonth(locale: Locale, day: string): string {
  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(new Date(`${day}T00:00:00Z`));
}

/** A day near today with its weekday, such as "Wednesday, February 3". */
export function formatDayName(locale: Locale, day: string): string {
  return new Intl.DateTimeFormat(locale, {
    weekday: "long",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${day}T00:00:00Z`));
}

/** The day of a moment in the time zone of the device, such as "2027-01-04". */
export function plainDateOf(value: Date): string {
  const part = (number: number) => String(number).padStart(2, "0");
  return `${value.getFullYear()}-${part(value.getMonth() + 1)}-${part(value.getDate())}`;
}

/** The name of an ISO weekday: 1 is Monday. */
export function weekdayName(locale: Locale, weekday: number): string {
  return new Intl.DateTimeFormat(locale, {
    weekday: "long",
    timeZone: "UTC",
    // 4 January 2027 is a Monday.
  }).format(new Date(Date.UTC(2027, 0, 3 + weekday)));
}

/** Its first three letters, such as "Wed", for a narrow column. */
export const shortWeekdayName = (locale: Locale, weekday: number) =>
  weekdayName(locale, weekday).slice(0, 3);
