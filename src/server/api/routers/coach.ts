import { z } from "zod";

import {
  coachClientProcedure,
  coachProcedure,
  createTRPCRouter,
} from "@/server/api/trpc";
import { clientIdInput, writeAsCoach } from "@/server/coaching/access";
import { getClient, listClients } from "@/server/coaching/queries";
import { endAsCoach } from "@/server/coaching/relationships";
import { Db } from "@/server/effect/db";
import { runProcedure } from "@/server/effect/trpc";

const clientsRouter = createTRPCRouter({
  /** Everyone the coach invited, trains or trained. */
  list: coachProcedure.query(({ ctx }) =>
    runProcedure(
      ctx.runtime,
      Db.use((db) => db.run((q) => listClients(q, ctx.coach)))
    )
  ),

  get: coachClientProcedure.query(({ ctx }) =>
    runProcedure(
      ctx.runtime,
      Db.use((db) => db.run((q) => getClient(q, ctx.subject)))
    )
  ),

  end: coachProcedure
    .input(z.object({ clientId: clientIdInput }))
    .mutation(({ ctx, input }) =>
      runProcedure(
        ctx.runtime,
        Db.use((db) =>
          db.transaction(writeAsCoach(ctx.coach, input.clientId, endAsCoach))
        )
      )
    ),
});

export const coachRouter = createTRPCRouter({
  clients: clientsRouter,
});
