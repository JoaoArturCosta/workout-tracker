import { TRPCError, initTRPC } from "@trpc/server";
import { Effect } from "effect";
import { ZodError, z } from "zod";

import { env } from "@/env.mjs";
import { ACCOUNT_HEADER, sessionFor } from "@/lib/account-header";
import { db, type Database } from "@/lib/db";
import { AccountDeletedError, checkSession } from "@/server/account/session-check";
import { readSession, type Session } from "@/server/auth/session-cookie";
import {
  clientIdInput,
  findCoach,
  findSubject,
  refuseAccess,
  // eslint-disable-next-line no-restricted-syntax -- The one place that has the session.
  signedInUserId,
} from "@/server/coaching/access";
import { Db } from "@/server/effect/db";
import {
  appRuntime,
  makeAppRuntime,
  type AppRuntime,
} from "@/server/effect/runtime";
import { runProcedure } from "@/server/effect/trpc";

export type CreateContextOptions = {
  session: Session | null;
  db?: Database;
};

export type TRPCContext = {
  session: Session | null;
  db: Database;
  /** Runs Effects on the same `db`. */
  runtime: AppRuntime;
};

/**
 * This helper generates the "internals" for a tRPC context. If you need to use it, you can export
 * it from here.
 *
 * Examples of things you may need it for:
 * - testing, so we don't have to build a request
 *
 * @see https://create.t3.gg/en/usage/trpc#-serverapitrpcts
 */
export const createInnerTRPCContext = (
  opts: CreateContextOptions,
): TRPCContext => {
  return {
    session: opts.session,
    db: opts.db ?? db,
    runtime: opts.db ? makeAppRuntime(opts.db) : appRuntime,
  };
};

/**
 * This is the actual context you will use in your router. It will be used to process every request
 * that goes through your tRPC endpoint.
 *
 * @see https://trpc.io/docs/context
 */
export const createTRPCContext = async (headers: Headers) => {
  const cookie = await readSession(headers, {
    secret: env.NEXTAUTH_SECRET,
    url: env.NEXTAUTH_URL,
  });
  // Only then the check: nobody may hear about an account they did not ask for.
  const session = sessionFor(cookie, headers.get(ACCOUNT_HEADER) ?? undefined);
  const check = session ? await checkSession(session.user.id) : "gone";
  if (session && check === "deleted") {
    throw new TRPCError({
      code: "UNAUTHORIZED",
      message: "This account was deleted",
      cause: new AccountDeletedError(session.user.id),
    });
  }
  if (check === "unknown") throw new TRPCError({ code: "SERVICE_UNAVAILABLE" });
  return createInnerTRPCContext({ session: check === "valid" ? session : null });
};

/**
 * 2. INITIALIZATION
 *
 * This is where the tRPC API is initialized, connecting the context and transformer. We also parse
 * ZodErrors so that you get typesafety on the frontend if your procedure fails due to validation
 * errors on the backend.
 */
const t = initTRPC.context<TRPCContext>().create({
  transformer: undefined,
  // Its own default sends stack traces to clients unless the host sets NODE_ENV.
  isDev: env.NODE_ENV === "development",
  errorFormatter({ shape, error }) {
    // Nobody wrote this message for the browser: it can hold SQL and values.
    if (error.code === "INTERNAL_SERVER_ERROR") {
      const { code, httpStatus, path } = shape.data;
      return {
        ...shape,
        message: "Something went wrong. Please try again.",
        data: { code, httpStatus, path, zodError: null, domainErrorCode: null, deletedAccountId: null },
      };
    }
    const domainErrorCode =
      typeof error.cause === "object" &&
      error.cause !== null &&
      "code" in error.cause &&
      typeof error.cause.code === "string"
        ? error.cause.code
        : null;
    return {
      ...shape,
      data: {
        ...shape.data,
        zodError:
          error.code === "BAD_REQUEST" && error.cause instanceof ZodError
            ? error.cause.flatten()
            : null,
        domainErrorCode,
        /** Whose data a device has to forget. */
        deletedAccountId:
          error.cause instanceof AccountDeletedError ? error.cause.accountId : null,
      },
    };
  },
});

/**
 * 3. ROUTER & PROCEDURE HELPERS
 *
 * These are helper functions and exports that help you create your tRPC router.
 */

/**
 * This is how you create new routers and sub-routers in your tRPC API.
 *
 * @see https://trpc.io/docs/router
 */
export const createTRPCRouter = t.router;

/**
 * Public (unauthenticated) procedure
 *
 * This is the base piece you use to build new queries and mutations on your tRPC API. It does not
 * guarantee that a user querying is authorized, but you can still access user session data if they
 * are logged in.
 */
export const publicProcedure = t.procedure;

/**
 * Protected (authenticated) procedure
 *
 * If you want a query or mutation to ONLY be accessible to logged in users, use this. It verifies
 * the session is valid and guarantees `ctx.session.user` is not null.
 *
 * @see https://trpc.io/docs/procedures
 */
export const protectedProcedure = t.procedure.use(({ ctx, next }) => {
  if (!ctx.session || !ctx.session.user) {
    throw new TRPCError({ code: "UNAUTHORIZED" });
  }
  return next({
    ctx: {
      // infers the `session` as non-nullable
      session: { ...ctx.session, user: ctx.session.user },
      /** Who is signed in, for what only that person may do. */
      self: signedInUserId(ctx.session),
      db: ctx.db,
    },
  });
});

/**
 * For someone with a coach profile. It says nothing about any client: a write
 * for one goes through `writeAsCoach` with this `ctx.coach`. `ctx.db` is gone, so
 * the database is reached only through `Db`, which cannot write outside a
 * transaction.
 */
export const coachProcedure = protectedProcedure.use(async ({ ctx, next }) => {
  const coach = await runProcedure(
    ctx.runtime,
    Effect.flatMap(Db, (db) =>
      db.run((q) => findCoach(q, ctx.session.user.id))
    ).pipe(
      Effect.flatMap((coach) =>
        coach ? Effect.succeed(coach) : refuseAccess("NOT_A_COACH")
      )
    )
  );
  return next({ ctx: { coach, db: undefined } });
});

/**
 * For reading one Active client's data. Everyone else gets the same 404. It
 * says nothing about other ids in the input, so each query also filters on
 * `ctx.subject.athleteId`.
 */
export const coachClientProcedure = coachProcedure
  .input(z.object({ clientId: clientIdInput }))
  .use(async ({ ctx, input, next }) => {
    const subject = await runProcedure(
      ctx.runtime,
      Effect.flatMap(Db, (db) =>
        db.run((q) => findSubject(q, ctx.coach, input.clientId))
      ).pipe(
        Effect.flatMap((subject) =>
          subject ? Effect.succeed(subject) : refuseAccess("CLIENT_NOT_FOUND")
        )
      )
    );
    return next({ ctx: { subject } });
  });
