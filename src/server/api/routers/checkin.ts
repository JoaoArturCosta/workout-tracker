import { DateTime, Effect } from "effect";

import {
  ClientWeekSchema,
  OwnWeekSchema,
  SaveDaySchema,
  SaveWeekSchema,
} from "@/lib/checkins/input";
import { createTRPCRouter, protectedProcedure } from "@/server/api/trpc";
import { findMembership, findReceived, writeAsClient } from "@/server/coaching/access";
import { readLatestWeight, readOwnWeek, saveDay, saveWeek } from "@/server/coaching/checkins";
import { readFeedback } from "@/server/coaching/feedback";
import {
  LatestWeightOutput,
  OkOutput,
  OwnReviewsOutput,
  OwnWeekOutput,
} from "@/server/coaching/outputs";
import { refuse } from "@/server/coaching/relationships";
import { Db } from "@/server/effect/db";
import { atOnce } from "@/server/effect/reads";
import { runProcedure } from "@/server/effect/trpc";

// What someone logs of their own days, and what a client sends their coach. A week
// needs an Active relationship. A day, the latest weight and the feedback that they were
// given do not.

export const checkinRouter = createTRPCRouter({
  /** The Coaching week that holds `date`. */
  week: protectedProcedure
    .input(OwnWeekSchema)
    .output(OwnWeekOutput)
    .query(({ ctx, input }) =>
      runProcedure(
        ctx.runtime,
        Effect.gen(function* () {
          const db = yield* Db;
          const now = yield* DateTime.nowAsDate;
          const own = yield* db.run((q) => findMembership(q, ctx.self));
          if (!own) return yield* refuse("RELATIONSHIP_NOT_FOUND");
          return yield* db.run((q) => readOwnWeek(q, own, input, now));
        })
      )
    ),

  /**
   * What each coach they have or had published to them, the newest week first. Null:
   * from now back.
   */
  reviews: protectedProcedure
    .input(ClientWeekSchema.strict())
    .output(OwnReviewsOutput)
    .query(({ ctx, input }) =>
      runProcedure(
        ctx.runtime,
        Effect.gen(function* () {
          const db = yield* Db;
          const now = yield* DateTime.nowAsDate;
          const received = yield* db.run((q) => findReceived(q, ctx.self));
          return yield* db.run((q) =>
            readFeedback(q, received, { date: input.date, now, inOrder: atOnce })
          );
        })
      )
    ),

  latestWeight: protectedProcedure
    .output(LatestWeightOutput)
    .query(({ ctx }) =>
      runProcedure(
        ctx.runtime,
        Db.use((db) => db.run((q) => readLatestWeight(q, ctx.self)))
      )
    ),

  /**
   * Send only the values that changed. Without a coach, only a date that is today
   * somewhere is open.
   */
  saveDay: protectedProcedure
    .input(SaveDaySchema)
    .output(OkOutput)
    .mutation(({ ctx, input }) =>
      runProcedure(
        ctx.runtime,
        Db.use((db) =>
          db.transaction(
            writeAsClient(ctx.self, (athlete) => saveDay(athlete, input))
          )
        )
      )
    ),

  /** Send only the answers that changed. `week` names the week in `report`. */
  saveWeek: protectedProcedure
    .input(SaveWeekSchema)
    .output(OkOutput)
    .mutation(({ ctx, input }) =>
      runProcedure(
        ctx.runtime,
        Db.use((db) =>
          db.transaction(
            writeAsClient(ctx.self, (athlete) => saveWeek(athlete, input))
          )
        )
      )
    ),
});
