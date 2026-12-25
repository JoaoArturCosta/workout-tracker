interface Dated {
  effectiveFrom: string;
}

/**
 * The Daily targets in force on `date`: the latest that start on or before it. Judge
 * a Coaching week by those of its first day.
 */
export const targetsInForce = <T extends Dated>(rows: readonly T[], date: string) =>
  rows.reduce<T | null>(
    (latest, row) =>
      row.effectiveFrom <= date && (!latest || row.effectiveFrom > latest.effectiveFrom)
        ? row
        : latest,
    null
  );

/** What replaces the current targets by the start of next week, or null. */
export const nextTargets = <T extends Dated>(
  rows: readonly T[],
  { current, next }: { current: string; next: string }
) => targetsInForce(rows.filter((row) => row.effectiveFrom > current), next);
