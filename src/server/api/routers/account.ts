import { createTRPCRouter, protectedProcedure } from "@/server/api/trpc";
import { deleteAccount } from "@/server/account/delete";
import { OkOutput } from "@/server/coaching/outputs";
import { runProcedure } from "@/server/effect/trpc";

export const accountRouter = createTRPCRouter({
  /** Everything about the person who is signed in. It takes no id, so it is nobody else. */
  delete: protectedProcedure
    .output(OkOutput)
    .mutation(({ ctx }) => runProcedure(ctx.runtime, deleteAccount(ctx.self))),
});
