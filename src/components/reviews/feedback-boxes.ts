import { TRPCClientError } from "@trpc/client";

import { FEEDBACK_LIMIT } from "@/lib/coaching/limits";
import { addDays } from "@/lib/coaching/weeks";

/** Long enough to think of the next word. */
const AUTOSAVE_MS = 2_000;
/** Between two tries of what was not saved, when nothing else happens. */
const RETRY_MS = 30_000;

export interface WeekOfClient {
  readonly clientId: string;
  readonly weekStart: string;
}
/** With the name, for the notice of a failed save. It can show on any page. */
export interface NamedWeek extends WeekOfClient {
  readonly clientName: string;
}
export interface Written extends WeekOfClient {
  /** What was stored when the coach typed. */
  readonly was: string;
  readonly text: string;
}

/**
 * What a coach typed about one week of one client. It names both, from the moment the
 * typing starts, so nothing that is sent later depends on the page that is open then.
 */
export interface FeedbackBox extends Written, NamedWeek {
  /** These were sent and no answer came, so each can be what is stored now. */
  readonly unanswered: readonly string[];
  readonly isMarking: boolean;
  /** The last save failed. */
  readonly failed: boolean;
  /** Another device stored this. The coach chooses, and until then nothing is sent. */
  readonly other: string | null;
}

/** The server takes the text without the spaces around it. */
const textOf = ({ text }: { text: string }) => text.trim();

export const isUnsaved = (box: FeedbackBox) =>
  box.unanswered.length > 0 || box.other !== null || textOf(box) !== box.was;

export const isTooLong = (text: string) => text.trim().length > FEEDBACK_LIMIT.maxLength;

/**
 * Whether the box shows what was typed. If all of it was saved it shows what is stored,
 * which can be newer. Its text can still have a space at the end that was not sent.
 */
export const showsTyped = (box: FeedbackBox, stored: string) =>
  isUnsaved(box) || box.was === stored;

export interface FeedbackServer {
  saveDraft: (written: Written) => Promise<unknown>;
  mark: (written: Written & { version: string }) => Promise<unknown>;
  readText: (week: WeekOfClient) => Promise<string>;
  /** Tells the coach that a text is not saved. They can be on another page. */
  reportUnsaved: (error: unknown, box: FeedbackBox) => void;
  /** The same for a week that was not marked. */
  reportUnmarked: (error: unknown, week: WeekOfClient) => void;
}

const EMPTY = { unanswered: [], isMarking: false, failed: false, other: null };

const refusalOf = (error: unknown): string | null =>
  error instanceof TRPCClientError ? (error.data?.domainErrorCode ?? null) : null;

/** Whether the same text would be refused again, as after the coaching ended. */
const isFinal = (error: unknown) =>
  error instanceof TRPCClientError && [400, 403, 404].includes(error.data?.httpStatus);

const keyOf = ({ clientId, weekStart }: WeekOfClient) => `${clientId}/${weekStart}`;

/**
 * The feedback boxes of all weeks, and what saves them. It is above the pages, so a
 * save goes on when its page is left.
 */
export function createFeedbackBoxes(server: FeedbackServer) {
  let boxes: ReadonlyMap<string, FeedbackBox> = new Map();
  let running = false;
  const listeners = new Set<() => void>();
  const timers = new Map<string, number>();
  /** The last job of each week. The next one starts after it. */
  const jobs = new Map<string, Promise<unknown>>();
  /** The weeks that are tried again now. */
  const retrying = new Set<string>();
  /** The weeks whose text was refused for good. Only the coach tries these again. */
  const refused = new Set<string>();

  const put = (key: string, box: FeedbackBox) => {
    boxes = new Map(boxes).set(key, box);
    for (const listener of listeners) listener();
  };
  const boxOf = (key: string) => {
    const box = boxes.get(key);
    if (!box) throw new Error(`No feedback box for ${key}`);
    return box;
  };
  const change = (key: string, changes: Partial<FeedbackBox>) =>
    put(key, { ...boxOf(key), ...changes });

  const stopTimer = (key: string) => {
    window.clearTimeout(timers.get(key));
    timers.delete(key);
  };
  const saveLater = (key: string) => {
    stopTimer(key);
    if (running) timers.set(key, window.setTimeout(() => void save(key), AUTOSAVE_MS));
  };

  /** One at a time for each week, so none overtakes another. */
  const enqueue = <A>(key: string, job: () => Promise<A>) => {
    const next = (jobs.get(key) ?? Promise.resolve()).then(job);
    jobs.set(key, next);
    return next;
  };

  /** Sends a text for as long as only the coach's own earlier sends are in its way. */
  const send = async (key: string, text: string, request: (written: Written) => Promise<unknown>) => {
    for (;;) {
      const { clientId, weekStart, was, unanswered } = boxOf(key);
      change(key, { unanswered: [...unanswered, text] });
      try {
        await request({ clientId, weekStart, was, text });
        return change(key, { was: text, unanswered: [], failed: false });
      } catch (error) {
        const refusal = refusalOf(error);
        // A refusal is an answer: this one was not stored.
        if (refusal) change(key, { unanswered });
        if (refusal !== "REVIEW_CHANGED") throw error;
        const stored = await server.readText({ clientId, weekStart });
        if (stored === was) throw error;
        if (stored !== text && !unanswered.includes(stored)) {
          change(key, { other: stored, unanswered: [] });
          throw error;
        }
        change(key, { was: stored, unanswered: [] });
      }
    }
  };

  const save = (key: string) => {
    stopTimer(key);
    return enqueue(key, async () => {
      const box = boxOf(key);
      if (!running || !isUnsaved(box) || box.other !== null || isTooLong(box.text)) return;
      try {
        await send(key, textOf(box), server.saveDraft);
        refused.delete(key);
        // Typed since, and nobody waits to save it.
        if (isUnsaved(boxOf(key)) && !timers.has(key)) saveLater(key);
      } catch (error) {
        change(key, { failed: true });
        if (isFinal(error)) refused.add(key);
        else refused.delete(key);
        // The next account does not hear about it, nor a coach who discarded the text.
        if (running && isUnsaved(boxOf(key))) server.reportUnsaved(error, boxOf(key));
      }
    });
  };

  /** Several events can say at once that the connection is back. One try is enough. */
  const retry = () => {
    for (const [key, box] of boxes) {
      if (!box.failed || !isUnsaved(box) || refused.has(key) || retrying.has(key)) continue;
      retrying.add(key);
      void save(key).finally(() => retrying.delete(key));
    }
  };
  const retryInSight = () => {
    if (document.visibilityState === "visible") retry();
  };

  const type = ({ clientId, weekStart, clientName }: NamedWeek, stored: string, text: string) => {
    const key = keyOf({ clientId, weekStart });
    const now = boxes.get(key);
    const goesOn = now !== undefined && showsTyped(now, stored);
    put(key, goesOn ? { ...now, text } : { ...EMPTY, clientId, weekStart, clientName, was: stored, text });
    if (isUnsaved(boxOf(key))) saveLater(key);
    else stopTimer(key);
  };

  return {
    /** Returns how to stop: what one account typed is not sent for the next. */
    start: () => {
      running = true;
      const interval = window.setInterval(retry, RETRY_MS);
      window.addEventListener("online", retry);
      window.addEventListener("focus", retry);
      document.addEventListener("visibilitychange", retryInSight);
      return () => {
        running = false;
        window.clearInterval(interval);
        window.removeEventListener("online", retry);
        window.removeEventListener("focus", retry);
        document.removeEventListener("visibilitychange", retryInSight);
        for (const key of [...timers.keys()]) stopTimer(key);
      };
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    all: () => boxes,
    find: (week: WeekOfClient) => boxes.get(keyOf(week)),
    /** The box of the week that holds a date. An address can name any day, or none. */
    findOn: (clientId: string, date: string) =>
      [...boxes.values()].find(
        (box) =>
          box.clientId === clientId &&
          box.weekStart <= date &&
          date < addDays(box.weekStart, 7)
      ),

    /** `stored` is the text that the page shows as stored. */
    type,
    /** The coach left the box: what they typed since the last try is sent now. */
    leave: (week: WeekOfClient) => (timers.has(keyOf(week)) ? save(keyOf(week)) : undefined),
    /** The coach asks for it. */
    save: (week: WeekOfClient) => (boxes.has(keyOf(week)) ? save(keyOf(week)) : undefined),

    /** The text as it is now, for the numbers that `version` names. True once it is done. */
    mark: (week: NamedWeek, stored: string, version: string): Promise<boolean> => {
      const key = keyOf(week);
      const now = boxes.get(key);
      type(week, stored, now && showsTyped(now, stored) ? now.text : stored);
      stopTimer(key);
      const text = textOf(boxOf(key));
      change(key, { isMarking: true });
      return enqueue(key, async () => {
        try {
          if (!running || boxOf(key).other !== null) return false;
          await send(key, text, (written) => server.mark({ ...written, version }));
          return true;
        } catch (error) {
          if (running) server.reportUnmarked(error, week);
          return false;
        } finally {
          change(key, { isMarking: false });
          const box = boxOf(key);
          if (isUnsaved(box) && box.other === null && !timers.has(key)) saveLater(key);
        }
      });
    },

    /** Gives up what was typed. The box stays, for a save that is on its way. */
    discard: (week: WeekOfClient) => {
      const key = keyOf(week);
      stopTimer(key);
      change(key, { text: boxOf(key).was, unanswered: [], failed: false, other: null });
    },

    /** Ends a conflict with the text of the other device. */
    takeOther: (week: WeekOfClient) => {
      const { other } = boxOf(keyOf(week));
      if (other !== null) change(keyOf(week), { text: other, was: other, other: null, failed: false });
    },
    /** Ends it with the text of this one. */
    keepOwn: (week: WeekOfClient) => {
      const { other } = boxOf(keyOf(week));
      if (other === null) return;
      change(keyOf(week), { was: other, other: null });
      void save(keyOf(week));
    },
  };
}
export type FeedbackBoxes = ReturnType<typeof createFeedbackBoxes>;
