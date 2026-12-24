import { DateTime, Option } from "effect";

import type { Subject } from "./access";

/**
 * The instant at which `since` begins where the athlete is. Compare a timestamp
 * with this and never with `since`: near midnight a date alone lets the coach
 * read a workout of the day before.
 */
export const sinceInstant = ({
  since,
  timeZone,
}: Pick<Subject, "since" | "timeZone">): Date => {
  const [year, month, day] = since.split("-").map(Number);
  const start = DateTime.makeZoned(
    { year, month, day },
    { timeZone, adjustForTimeZone: true }
  );
  return DateTime.toDateUtc(Option.getOrThrow(start));
};
