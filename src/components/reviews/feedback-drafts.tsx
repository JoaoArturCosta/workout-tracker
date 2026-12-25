import {
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { getQueryKey } from "@trpc/react-query";

import {
  createFeedbackBoxes,
  isUnsaved,
  type FeedbackBoxes,
  type WeekOfClient,
} from "@/components/reviews/feedback-boxes";
import type { ReviewWeek } from "@/components/reviews/types";
import { createUnsavedNotices } from "@/components/reviews/unsaved-notices";
import { toast } from "@/components/ui/toast";
import { useReportFailure } from "@/hooks/use-report-failure";
import { holdReload } from "@/lib/app-update";
import { api, type RouterInputs } from "@/lib/trpc";

const FeedbackContext = createContext<FeedbackBoxes | null>(null);

/** The toast of a mark, or of a week opened again, that failed. A mark that succeeds ends it. */
export const REVIEW_FAILURE = "review";

/** The key of `coach.reviews.week` with its input, as tRPC makes it. */
type WeekKey = readonly [unknown, { input?: RouterInputs["coach"]["reviews"]["week"] }?];

/** The pages that show a week of this client. */
const pagesOf = (clientId: string) => ({
  queryKey: getQueryKey(api.coach.reviews.week),
  predicate: ({ queryKey }: { queryKey: readonly unknown[] }) =>
    (queryKey as WeekKey)[1]?.input?.clientId === clientId,
});

/** Reads the weeks of a client again, on the page that is open. */
const readAgain = (queryClient: QueryClient, clientId: string) =>
  void queryClient.invalidateQueries(pagesOf(clientId));

/**
 * Shows what was stored without reading the whole week again. An answer that is on its
 * way can be from before that, so it is asked again.
 */
async function noteStored(
  queryClient: QueryClient,
  { clientId, weekStart }: WeekOfClient,
  change: (now: ReviewWeek["review"]) => ReviewWeek["review"]
) {
  const pages = pagesOf(clientId);
  const isReading = queryClient.isFetching(pages) > 0;
  if (isReading) await queryClient.cancelQueries(pages);
  queryClient.setQueriesData<ReviewWeek>(pages, (answer) => {
    if (answer?.week.weekStart !== weekStart) return answer;
    const review = change(answer.review);
    return {
      ...answer,
      review,
      trend: answer.trend.map((week) =>
        week.weekStart === weekStart ? { ...week, review: review.state } : week
      ),
    };
  });
  if (isReading) readAgain(queryClient, clientId);
}

/**
 * Holds what a coach typed about a week and saves it. It is above the pages, so a draft
 * is saved when its page is left, and below the account, so nobody else gets it. Until
 * it is saved it stays in memory and goes nowhere else.
 */
export function FeedbackDrafts({ children }: { children: ReactNode }) {
  const { client } = api.useUtils();
  const queryClient = useQueryClient();
  const report = useReportFailure();
  const [notices] = useState(createUnsavedNotices);
  const [boxes] = useState(() => {
    const { week, saveDraft, mark } = client.coach.reviews;
    return createFeedbackBoxes({
      saveDraft: async (written) => {
        await saveDraft.mutate(written);
        await noteStored(queryClient, written, (now) => ({
          ...now,
          text: written.text,
          state: now.reviewedAt ? now.state : written.text ? "draft" : "none",
        }));
      },
      mark: async (written) => {
        await mark.mutate(written);
        toast.dismiss(REVIEW_FAILURE);
        await noteStored(queryClient, written, () => ({
          text: written.text,
          published: written.text || null,
          state: "reviewed",
          reviewedAt: new Date().toISOString(),
          changedSince: false,
        }));
        readAgain(queryClient, written.clientId);
      },
      readText: async ({ clientId, weekStart }) =>
        (await week.query({ clientId, date: weekStart })).review.text,
      reportUnsaved: (error, box) => {
        notices.show(error, box);
        readAgain(queryClient, box.clientId);
      },
      reportUnmarked: (error, { clientId }) => {
        report(error, { id: REVIEW_FAILURE });
        readAgain(queryClient, clientId);
      },
    });
  });
  useEffect(() => {
    const stop = boxes.start();
    const unsubscribe = boxes.subscribe(() => notices.settle(boxes.all().values()));
    return () => {
      unsubscribe();
      stop();
      notices.clear();
    };
  }, [boxes, notices]);
  return (
    <FeedbackContext value={boxes}>
      <KeepsTab boxes={boxes} />
      {children}
    </FeedbackContext>
  );
}

/** The browser then asks before the tab closes. */
const askFirst = (event: BeforeUnloadEvent) => event.preventDefault();

/**
 * Keeps the tab open while something is not saved. Its own component, so that typing does
 * not render every page.
 */
function KeepsTab({ boxes }: { boxes: FeedbackBoxes }) {
  const all = useSyncExternalStore(boxes.subscribe, boxes.all);
  const holds = [...all.values()].some(isUnsaved);
  useEffect(() => {
    if (!holds) return;
    const letGo = holdReload();
    window.addEventListener("beforeunload", askFirst);
    return () => {
      letGo();
      window.removeEventListener("beforeunload", askFirst);
    };
  }, [holds]);
  return null;
}

function useBoxes() {
  const boxes = useContext(FeedbackContext);
  if (!boxes) throw new Error("FeedbackDrafts is missing");
  return boxes;
}

/** The feedback box of one week, or undefined until the coach types in it. */
export function useFeedbackBox(week: WeekOfClient) {
  const boxes = useBoxes();
  const box = useSyncExternalStore(boxes.subscribe, () => boxes.find(week));
  return { box, boxes };
}

/** The same for the week that holds a date, where no answer of the server names it. */
export function useFeedbackBoxOn(clientId: string, date: string) {
  const boxes = useBoxes();
  const box = useSyncExternalStore(boxes.subscribe, () => boxes.findOn(clientId, date));
  return { box, boxes };
}

/** After a change that no feedback box made. */
export function useNoteReview() {
  const queryClient = useQueryClient();
  return {
    noteStored: noteStored.bind(null, queryClient),
    readAgain: readAgain.bind(null, queryClient),
  };
}
