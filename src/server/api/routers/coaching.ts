import { Effect } from "effect";
import { z } from "zod";

import { AcceptInviteSchema } from "@/lib/coaching";
import {
  createTRPCRouter,
  protectedProcedure,
  publicProcedure,
} from "@/server/api/trpc";
import { hashInviteToken } from "@/server/coaching/invite-token";
import {
  AcceptedOutput,
  InviteOutput,
  OkOutput,
  StatusOutput,
} from "@/server/coaching/outputs";
import { describeInvite, findInvite, getStatus } from "@/server/coaching/queries";
import {
  acceptInvite,
  endAsClient,
  openInvite,
} from "@/server/coaching/relationships";
import { Db } from "@/server/effect/db";
import { runProcedure } from "@/server/effect/trpc";

// What a client does with a coach. Any signed-in person can become one.

const inviteRouter = createTRPCRouter({
  /**
   * The one coaching procedure that works signed out. A mutation, because the
   * browser puts the input of a query in the address, where logs keep it.
   */
  read: publicProcedure
    .input(z.object({ token: z.string() }))
    .output(InviteOutput)
    .mutation(({ ctx, input }) =>
      runProcedure(
        ctx.runtime,
        Effect.gen(function* () {
          const db = yield* Db;
          const hash = hashInviteToken(input.token);
          const found = hash ? yield* db.run((q) => findInvite(q, hash)) : null;
          const invite = yield* openInvite(found);
          return yield* db.run((q) =>
            describeInvite(q, invite, ctx.session?.user?.id ?? null)
          );
        })
      )
    ),

  accept: protectedProcedure
    .input(AcceptInviteSchema)
    .output(AcceptedOutput)
    .mutation(({ ctx, input }) =>
      runProcedure(
        ctx.runtime,
        Db.use((db) => db.transaction(acceptInvite(ctx.session.user.id, input)))
      )
    ),
});

export const coachingRouter = createTRPCRouter({
  status: protectedProcedure.output(StatusOutput).query(({ ctx }) =>
    runProcedure(
      ctx.runtime,
      Db.use((db) => db.run((q) => getStatus(q, ctx.session.user.id)))
    )
  ),

  end: protectedProcedure
    .input(z.object({ relationshipId: z.string().uuid() }))
    .output(OkOutput)
    .mutation(({ ctx, input }) =>
      runProcedure(
        ctx.runtime,
        Db.use((db) =>
          db.transaction(endAsClient(ctx.session.user.id, input.relationshipId))
        )
      )
    ),

  invite: inviteRouter,
});
