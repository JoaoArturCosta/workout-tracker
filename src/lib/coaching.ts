import { z } from "zod";

/**
 * Names the consent text a client agrees to, in every language. Change it with
 * any change to that text. It is stored with each consent.
 */
export const CONSENT_VERSION = "2027-01";

/** What the coach calls the client. Only the coach sees it. */
export const ClientLabelSchema = z.string().trim().min(1, "Enter a name").max(80);

const yearsFromToday = (years: number) => {
  const date = new Date();
  date.setUTCFullYear(date.getUTCFullYear() + years);
  return date.toISOString().slice(0, 10);
};

/** The first local date of the client's data that the coach may read. */
export const StartDateSchema = z
  .string()
  .date()
  .refine(
    (date) => date >= yearsFromToday(-1) && date <= yearsFromToday(1),
    "Choose a date within a year of today"
  );

/** ISO weekday: 1 is Monday. */
export const CheckinWeekdaySchema = z.number().int().min(1).max(7);
