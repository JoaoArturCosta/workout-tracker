import type { RouterOutputs } from "@/lib/trpc";

/** What a coach reads to review one Coaching week. */
export type ReviewWeek = RouterOutputs["coach"]["reviews"]["week"];
export type TrendWeek = ReviewWeek["trend"][number];
