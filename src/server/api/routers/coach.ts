import { z } from "zod";

import {
  CheckinWeekdaySchema,
  ClientLabelSchema,
  StartDateSchema,
} from "@/lib/coaching";
import {
  coachClientProcedure,
  coachProcedure,
  createTRPCRouter,
} from "@/server/api/trpc";
import { clientIdInput, writeAsCoach } from "@/server/coaching/access";
import { getClient, listClients } from "@/server/coaching/queries";
import {
  cancelInvite,
  createInvite,
  endAsCoach,
  reinvite,
  renewInvite,
  updateInvite,
} from "@/server/coaching/relationships";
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

const InviteTermsSchema = z.object({
  label: ClientLabelSchema,
  startDate: StartDateSchema,
  checkinWeekday: CheckinWeekdaySchema,
});
const OwnInviteSchema = z.object({ relationshipId: z.string().uuid() });

// They change the coach's own row and touch no data of an athlete, so they need
// no `Subject`. The link is in the answer once, and cannot be read again.
const invitesRouter = createTRPCRouter({
  create: coachProcedure.input(InviteTermsSchema).mutation(({ ctx, input }) =>
    runProcedure(
      ctx.runtime,
      Db.use((db) => db.transaction(createInvite(ctx.coach, input)))
    )
  ),

  update: coachProcedure
    .input(OwnInviteSchema.merge(InviteTermsSchema))
    .mutation(({ ctx, input }) =>
      runProcedure(
        ctx.runtime,
        Db.use((db) => db.transaction(updateInvite(ctx.coach, input)))
      )
    ),

  renew: coachProcedure.input(OwnInviteSchema).mutation(({ ctx, input }) =>
    runProcedure(
      ctx.runtime,
      Db.use((db) => db.transaction(renewInvite(ctx.coach, input.relationshipId)))
    )
  ),

  cancel: coachProcedure.input(OwnInviteSchema).mutation(({ ctx, input }) =>
    runProcedure(
      ctx.runtime,
      Db.use((db) => db.transaction(cancelInvite(ctx.coach, input.relationshipId)))
    )
  ),

  /** The Check-in day is not an input: it never changes for a former client. */
  reinvite: coachProcedure
    .input(OwnInviteSchema.extend({ startDate: StartDateSchema }))
    .mutation(({ ctx, input }) =>
      runProcedure(
        ctx.runtime,
        Db.use((db) => db.transaction(reinvite(ctx.coach, input)))
      )
    ),
});

export const coachRouter = createTRPCRouter({
  clients: clientsRouter,
  invites: invitesRouter,
});
