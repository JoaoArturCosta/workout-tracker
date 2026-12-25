import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

import type { Typed } from "@/components/coaching/use-draft-form";
import type { DayField } from "@/lib/checkins/summary";
import { holdReload } from "@/lib/app-update";
import type { WEEKLY_LIMITS } from "@/lib/coaching/limits";

export type DayDraft = Typed<DayField>;
export type WeekTyped = Typed<keyof typeof WEEKLY_LIMITS>;
export interface WeekDraft {
  readonly typed: WeekTyped;
  /** The `updatedAt` of the check-in on the screen when they began. Null: none was sent. */
  readonly over: string | null;
}

interface WeekDrafts {
  readonly [weekStart: string]: WeekDraft;
}

interface Drafts {
  /** The day to log that someone chose, and the date on which they did. */
  readonly chosen: { readonly date: string; readonly on: string } | null;
  readonly days: { readonly [date: string]: DayDraft };
  /** By the relationship, then by the first day of the week. */
  readonly weeks: { readonly [relationshipId: string]: WeekDrafts };
  /** The forms that are being saved, each with a name of its own. */
  readonly saving: readonly string[];
}

const none: Drafts = { chosen: null, days: {}, weeks: {}, saving: [] };

const holdsDraft = ({ days, weeks }: Drafts) =>
  Object.keys(days).length + Object.keys(weeks).length > 0;

const useDraftState = () => {
  const [drafts, setDrafts] = useState(none);
  return { drafts, setDrafts };
};
const DraftContext = createContext<ReturnType<typeof useDraftState> | null>(null);

/**
 * Holds what was typed in a check-in and not saved. It is above the pages, so it
 * outlives a look at another one, and below the account, so nobody else gets it.
 * It is health data: it stays in memory and goes nowhere else.
 */
export function CheckinDrafts({ children }: { children: ReactNode }) {
  const state = useDraftState();
  const holds = holdsDraft(state.drafts);
  useEffect(() => (holds ? holdReload() : undefined), [holds]);
  return <DraftContext value={state}>{children}</DraftContext>;
}

/** `drafts` without the ones that hold nothing. */
const changed = <Draft extends object>(
  drafts: { readonly [key: string]: Draft },
  key: string,
  change: (now: Draft) => Draft
) => {
  const { [key]: now = {} as Draft, ...others } = drafts;
  const next = change(now);
  return Object.keys(next).length > 0 ? { ...others, [key]: next } : others;
};

/**
 * The day to show on `today`. A choice holds for the date on which it was made, and
 * for as long as its day has something that is not saved.
 */
const shownOn = (today: string, { chosen, days }: Drafts) =>
  chosen && (chosen.on === today || days[chosen.date]) ? chosen.date : today;

export function useCheckinDrafts() {
  const state = useContext(DraftContext);
  if (!state) throw new Error("CheckinDrafts is missing");
  const { drafts, setDrafts } = state;
  const { chosen, days, weeks } = drafts;
  return {
    days,
    /** By the relationship: what was typed for one coach is not for the next. */
    weeks,
    shownOn: (today: string) => shownOn(today, drafts),
    holdsDraft: holdsDraft(drafts),
    /** In a form that is on the screen: the chosen day, or a week. */
    holdsUnsaved:
      (chosen !== null && days[chosen.date] !== undefined) || Object.keys(weeks).length > 0,
    isSaving: (form: string) => drafts.saving.includes(form),
    /** A save goes on when its form is gone, and a new form must know of it. */
    whileSaving: async <A,>(form: string, save: () => Promise<A>) => {
      setDrafts((now) => ({ ...now, saving: [...now.saving, form] }));
      try {
        return await save();
      } finally {
        setDrafts((now) => ({ ...now, saving: now.saving.filter((other) => other !== form) }));
      }
    },
    choose: (date: string, today: string) =>
      setDrafts((now) => ({ ...now, chosen: { date, on: today } })),
    /** Keeps the page on a day that was just saved, unless it moved to another one. */
    stayOn: (date: string, today: string) =>
      setDrafts((now) =>
        now.chosen?.date === date ? { ...now, chosen: { date, on: today } } : now
      ),
    /** Typing in the day that is shown chooses it, so midnight does not change it. */
    typeDay: (date: string, today: string, change: (now: DayDraft) => DayDraft) =>
      setDrafts((now) => ({
        ...now,
        chosen: shownOn(today, now) === date ? { date, on: today } : now.chosen,
        days: changed(now.days, date, change),
      })),
    /** `shown` is the `updatedAt` of the check-in on the screen. */
    typeWeek: (
      relationshipId: string,
      weekStart: string,
      shown: string | null,
      change: (now: WeekTyped) => WeekTyped
    ) =>
      setDrafts((now) => ({
        ...now,
        weeks: changed(now.weeks, relationshipId, (own) => {
          const { [weekStart]: draft = { typed: {}, over: shown }, ...others } = own;
          const typed = change(draft.typed);
          return Object.keys(typed).length > 0
            ? { ...others, [weekStart]: { ...draft, typed } }
            : others;
        }),
      })),
    /** After a save of their own, what they typed since is over what it stored. */
    rebaseWeek: (relationshipId: string, weekStart: string, over: string | null) =>
      setDrafts((now) => {
        const own = now.weeks[relationshipId];
        const draft = own?.[weekStart];
        if (!draft) return now;
        return {
          ...now,
          weeks: { ...now.weeks, [relationshipId]: { ...own, [weekStart]: { ...draft, over } } },
        };
      }),
  };
}
