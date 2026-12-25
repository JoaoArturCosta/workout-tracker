import { createTRPCRouter } from "@/server/api/trpc";
import { accountRouter } from "@/server/api/routers/account";
import { checkinRouter } from "@/server/api/routers/checkin";
import { coachRouter } from "@/server/api/routers/coach";
import { coachingRouter } from "@/server/api/routers/coaching";
import { exerciseRouter } from "@/server/api/routers/exercise";
import { templateRouter } from "@/server/api/routers/template";
import { sessionRouter } from "@/server/api/routers/session";
import { progressRouter } from "@/server/api/routers/progress";
import { deviceRouter } from "@/server/api/routers/device";
import { preferencesRouter } from "@/server/api/routers/preferences";

/**
 * This is the primary router for your server.
 *
 * All routers added in /api/routers should be manually added here.
 */
export const appRouter = createTRPCRouter({
  account: accountRouter,
  coach: coachRouter,
  coaching: coachingRouter,
  checkin: checkinRouter,
  exercise: exerciseRouter,
  template: templateRouter,
  session: sessionRouter,
  progress: progressRouter,
  device: deviceRouter,
  preferences: preferencesRouter,
});

// export type definition of API
export type AppRouter = typeof appRouter;
