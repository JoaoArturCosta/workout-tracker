import { DateTime, Effect } from "effect";

import { OwnWeekSchema, SaveDaySchema, SaveWeekSchema } from "@/lib/checkins/input";
import { createTRPCRouter, protectedProcedure } from "@/server/api/trpc";
import { findMembership, writeAsClient } from "@/server/coaching/access";
import { readOwnWeek, saveDay, saveWeek } from "@/server/coaching/checkins";
import { OkOutput, OwnWeekOutput } from "@/server/coaching/outputs";
import { refuse } from "@/server/coaching/relationships";
import { Db } from "@/server/effect/db";
import { runProcedure } from "@/server/effect/trpc";

// What a client logs for their coach. It needs an Active relationship.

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

  /** Send only the values that changed. */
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
