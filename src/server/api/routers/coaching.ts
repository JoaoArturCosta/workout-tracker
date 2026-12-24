import { DateTime, Effect } from "effect";
import { z } from "zod";

import { AcceptInviteSchema } from "@/lib/coaching";
import { IntakeSchema } from "@/lib/coaching/profile";
import {
  createTRPCRouter,
  protectedProcedure,
  publicProcedure,
} from "@/server/api/trpc";
import { findMembership, writeAsClient } from "@/server/coaching/access";
import { hashInviteToken } from "@/server/coaching/invite-token";
import {
  AcceptedOutput,
  InviteOutput,
  OkOutput,
  OwnProfileOutput,
  StatusOutput,
} from "@/server/coaching/outputs";
import { getOwnProfile, saveIntake } from "@/server/coaching/profiles";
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

const profileRouter = createTRPCRouter({
  /** The client's own intake and the targets their coach set. Null without a coach. */
  get: protectedProcedure.output(OwnProfileOutput.nullable()).query(({ ctx }) =>
    runProcedure(
      ctx.runtime,
      Effect.gen(function* () {
        const db = yield* Db;
        const now = yield* DateTime.nowAsDate;
        return yield* db.run(async (q) => {
          const own = await findMembership(q, ctx.session.user.id);
          return own && getOwnProfile(q, own, now);
        });
      })
    )
  ),

  /** Send only the fields that changed. */
  updateIntake: protectedProcedure
    .input(IntakeSchema)
    .output(OkOutput)
    .mutation(({ ctx, input }) =>
      runProcedure(
        ctx.runtime,
        Db.use((db) =>
          db.transaction(
            writeAsClient(ctx.session.user.id, (athlete) => saveIntake(athlete, input))
          )
        )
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
  profile: profileRouter,
});
