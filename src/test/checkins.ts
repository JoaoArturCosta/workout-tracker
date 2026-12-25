import { refuse } from "@/test/api";
import { summarizeWeek, type DayValues } from "@/lib/checkins/summary";
import { offeredDays, weeksToReport } from "@/lib/checkins/window";
import type { TargetValues } from "@/lib/coaching/profile";
import { addDays, weekStartOf } from "@/lib/coaching/weeks";
import type { RouterInputs, RouterOutputs } from "@/lib/trpc";

type OwnWeek = RouterOutputs["checkin"]["week"];
type SentWeekly = NonNullable<OwnWeek["checkin"]>;
type Weekly = Omit<SentWeekly, "updatedAt">;

export const NO_DAY: DayValues = {
  weightKg: null,
  caloriesKcal: null,
  proteinG: null,
  carbsG: null,
  fatG: null,
  sleepHours: null,
  steps: null,
  cardioMinutes: null,
};
export const NO_TARGETS: TargetValues = {
  steps: null,
  caloriesKcal: null,
  proteinG: null,
  carbsG: null,
  fatG: null,
  sleepHours: null,
  cardioMinutesWeek: null,
  workoutsWeek: null,
  waterL: null,
};

const NO_SCORES = {
  adherence: null,
  hunger: null,
  sleepQuality: null,
  energy: null,
  stress: null,
  drive: null,
};

/** The check-ins of one client whose Check-in day is Monday, as the server keeps them. */
export function checkinServer({
  sharedFrom = "2027-01-04",
  relationshipId = "00000000-0000-4000-8000-000000000001",
  targets = null as TargetValues | null,
  workouts = 0,
  /** The date where the client is. Nobody gave them another time zone. */
  today = undefined as string | undefined,
} = {}) {
  const days = new Map<string, DayValues>();
  const weeklies = new Map<string, Weekly>();
  /** The first days of the weeks that the coach has marked. */
  const reviewed = new Set<string>();
  const versions = new WeakMap<Weekly, string>();
  let changes = 0;
  /** With its `updatedAt`. A test that puts another object in `weeklies` changes it. */
  const sentFor = (weekStart: string): SentWeekly | null => {
    const weekly = weeklies.get(weekStart);
    if (!weekly) return null;
    const updatedAt = versions.get(weekly) ?? new Date(Date.UTC(2027, 0, 1) + ++changes).toISOString();
    versions.set(weekly, updatedAt);
    return { ...weekly, updatedAt };
  };
  const refuseReviewed = (date: string) => {
    if (reviewed.has(weekStartOf(date, 1))) refuse(409, "WEEK_REVIEWED");
  };
  const listed = (from: string, to: string) =>
    [...days].filter(([date]) => from <= date && date <= to).sort()
      .map(([localDate, values]) => ({ localDate, ...values }));
  const week = (date: string) => {
    const weekStart = weekStartOf(date, 1);
    const now = today ?? new Date().toLocaleDateString("sv-SE");
    const ended = now > addDays(weekStart, 6);
    const shared = (from: string, to: string) => listed(from > sharedFrom ? from : sharedFrom, to);
    return {
      weekStart,
      days: shared(weekStart, addDays(weekStart, 6)),
      checkin: weeklies.get(weekStart) ?? null,
      targets,
      summary: summarizeWeek({
        week: shared(weekStart, addDays(weekStart, 6)),
        before: shared(addDays(weekStart, -7), addDays(weekStart, -1)),
        workouts,
        targets,
        isWhole: sharedFrom <= weekStart,
        ended,
      }),
      ended,
      changedAt: null as string | null,
    };
  };
  return {
    days,
    weeklies,
    reviewed,
    clientWeek: week,
    /** Set to refuse or fail the next answers. */
    broken: {} as { read?: () => never; save?: () => never },
    handlers() {
      return {
        "checkin.week": ({ date, today }: { date: string; today: string }): OwnWeek => {
          this.broken.read?.();
          const { weekStart, ...rest } = week(date);
          const reports = weeksToReport(today, 1)
            .filter((start) => addDays(start, 6) >= sharedFrom && !reviewed.has(start))
            .map((start) => ({ weekStart: start, checkin: sentFor(start) }));
          return {
            weekStart,
            ...rest,
            relationshipId,
            checkin: sentFor(weekStart),
            days: listed(weekStart, addDays(weekStart, 6)),
            reviewed: reviewed.has(weekStart),
            sharedFrom,
            today,
            openDays: offeredDays(today, 1),
            report: reports.find(({ checkin }) => !checkin) ?? reports.at(-1) ?? null,
          };
        },
        // Nothing was published. Tests of the feedback answer this themselves.
        "checkin.reviews": (): RouterOutputs["checkin"]["reviews"] => ({
          reviews: [],
          earlier: null,
          latest: null,
          newCount: 0,
        }),
        "checkin.latestWeight": (): RouterOutputs["checkin"]["latestWeight"] => {
          const [latest] = listed("2000-01-01", "2100-12-31").reverse()
            .flatMap(({ localDate, weightKg }) =>
              weightKg === null ? [] : [{ date: localDate, weightKg }]
            );
          return latest ?? null;
        },
        "checkin.saveDay": ({ date, values }: { date: string; values: Partial<DayValues> }) => {
          this.broken.save?.();
          refuseReviewed(date);
          days.set(date, { ...NO_DAY, ...days.get(date), ...values });
          return { ok: true };
        },
        "checkin.saveWeek": ({
          weekStart,
          relationshipId: readFor = relationshipId,
          updatedAt,
          ...answers
        }: RouterInputs["checkin"]["saveWeek"]) => {
          this.broken.save?.();
          if (readFor !== relationshipId) refuse(404, "RELATIONSHIP_NOT_FOUND");
          refuseReviewed(weekStart);
          if (updatedAt !== undefined && updatedAt !== (sentFor(weekStart)?.updatedAt ?? null)) {
            refuse(409, "CHECKIN_WEEK_CHANGED");
          }
          const now = weeklies.get(weekStart) ?? { ...NO_SCORES, summary: null };
          weeklies.set(weekStart, { ...now, ...answers });
          return { ok: true };
        },
      };
    },
  };
}

export const down = (): never => {
  throw new Error("down");
};
export const refused = (code: string) => (): never => refuse(409, code);
