import { Auth, type AuthConfig } from "@auth/core";
import type { Adapter } from "@auth/core/adapters";
import Google from "@auth/core/providers/google";
import { DrizzleAdapter } from "@auth/drizzle-adapter";

import { ACCOUNT_HEADER, sessionFor } from "@/lib/account-header";
import { db } from "@/lib/db";
import { users, accounts, sessions, verificationTokens } from "@/lib/db/schema";
import { env } from "@/env.mjs";
import { checkSession } from "@/server/account/session-check";
import { describeForLog } from "@/server/api/log-error";
import {
  clearedSessionCookies,
  decodeSessionToken,
  encodeSessionToken,
  publicOrigin,
  readSession,
  SESSION_MAX_AGE_S,
  sessionCookieName,
  usesSecureCookies,
  type DeletedSession,
} from "./session-cookie";

export const AUTH_BASE_PATH = "/api/auth";

/**
 * The app asks Google who someone is, once. So it keeps none of the tokens it gets. And a
 * removed coach is nobody here: Auth.js links a Google account to the user of the cookie
 * that is left, and that person could then never sign in.
 */
function adapter(): Adapter {
  const drizzle: Adapter = DrizzleAdapter(db, {
    usersTable: users,
    accountsTable: accounts,
    sessionsTable: sessions,
    verificationTokensTable: verificationTokens,
  });
  return {
    ...drizzle,
    getUser: async (id) => {
      const user = await drizzle.getUser?.(id);
      return user && !(user as typeof users.$inferSelect).removedAt ? user : null;
    },
    linkAccount: (account) =>
      drizzle.linkAccount?.({
        ...account,
        access_token: undefined,
        id_token: undefined,
        refresh_token: undefined,
      }),
  };
}

export function authConfig(origin: string): AuthConfig {
  return {
    basePath: AUTH_BASE_PATH,
    secret: env.NEXTAUTH_SECRET,
    // `origin` comes from Vercel's proxy or our own settings.
    trustHost: true,
    useSecureCookies: usesSecureCookies(origin),
    cookies: { sessionToken: { name: sessionCookieName(origin) } },
    adapter: adapter(),
    providers: [
      Google({
        clientId: env.GOOGLE_CLIENT_ID,
        clientSecret: env.GOOGLE_CLIENT_SECRET,
      }),
    ],
    session: { strategy: "jwt", maxAge: SESSION_MAX_AGE_S },
    jwt: {
      encode: ({ token, maxAge }) =>
        encodeSessionToken({ ...token }, env.NEXTAUTH_SECRET, maxAge),
      decode: ({ token }) =>
        token
          ? decodeSessionToken(token, env.NEXTAUTH_SECRET)
          : Promise.resolve(null),
    },
    callbacks: {
      jwt({ token, user, account }) {
        if (account && user) token.userId = user.id;
        // Cookies from before still hold Google's token. Each renewal drops it.
        delete token.accessToken;
        return token;
      },
      session({ session, token }) {
        return {
          ...session,
          user: { ...session.user, id: token.userId as string },
        };
      },
      redirect({ url, baseUrl }) {
        if (url.startsWith("/")) return `${baseUrl}${url}`;
        return new URL(url).origin === baseUrl ? url : baseUrl;
      },
    },
    events: {
      signOut() {
        console.log("User signed out");
      },
    },
    logger: { error: logAuthError },
    debug: env.NODE_ENV === "development",
  };
}

/** Auth.js's own logger prints the failed query's values, the email included. */
function logAuthError(error: Error & { type?: unknown }) {
  // Auth.js keeps what it wrapped in `cause.err`, sometimes twice.
  let origin: Error = error;
  while (
    typeof origin.cause === "object" &&
    origin.cause !== null &&
    "err" in origin.cause &&
    origin.cause.err instanceof Error
  ) {
    origin = origin.cause.err;
  }
  console.error("Sign-in failed", {
    type: error.type ?? error.name,
    ...describeForLog(origin),
  });
}

/**
 * The answer about a session that is not to be used, or null to let Auth.js answer. It
 * is not in the `jwt` callback: Auth.js deletes the cookie when that throws, so a
 * database that is down would sign everybody out.
 */
async function refuseSession(headers: Headers, origin: string): Promise<Response | null> {
  const session = await readSession(headers, {
    secret: env.NEXTAUTH_SECRET,
    url: env.NEXTAUTH_URL,
  });
  if (!session) return null;
  const accountId = session.user.id;
  const check = await checkSession(accountId);
  if (check === "valid") return null;
  const answer = new Headers({ "cache-control": "private, no-store" });
  if (check === "unknown") return new Response(null, { status: 503, headers: answer });
  // The device of a deleted account signs out by itself, once it removed what it stored.
  // One that closes before that asks with the same cookie and is told again.
  if (check === "gone") {
    for (const cookie of clearedSessionCookies(headers, origin)) {
      answer.append("set-cookie", cookie);
    }
  }
  // Without `user`, older versions of the app read both as signed out.
  const body: DeletedSession | null =
    check === "deleted" ? { code: "ACCOUNT_DELETED", accountId } : null;
  return Response.json(body, { headers: answer });
}

/** Whether a sign-out names an account and the cookie is not, or no longer, of that one. */
async function isForAnother(headers: Headers): Promise<boolean> {
  const accountId = headers.get(ACCOUNT_HEADER) ?? undefined;
  if (!accountId) return false;
  const session = await readSession(headers, {
    secret: env.NEXTAUTH_SECRET,
    url: env.NEXTAUTH_URL,
  });
  return sessionFor(session, accountId) === null;
}

export async function handleAuth(request: Request): Promise<Response> {
  const origin = publicOrigin(request.headers, env.NEXTAUTH_URL);
  const { pathname, search, searchParams } = new URL(request.url);
  // Auth.js shows a failure in English. Its option for other pages would also
  // replace the sign-in page, which older versions of the app still open.
  const error = searchParams.get("error");
  if (
    pathname === `${AUTH_BASE_PATH}/error` ||
    (pathname === `${AUTH_BASE_PATH}/signin` && error !== null)
  ) {
    const page = new URL("/sign-in", origin);
    page.searchParams.set("error", error ?? "unknown");
    return Response.redirect(page);
  }
  if (pathname === `${AUTH_BASE_PATH}/session`) {
    const refusal = await refuseSession(request.headers, origin);
    if (refusal) return refusal;
  }
  if (pathname === `${AUTH_BASE_PATH}/signout` && (await isForAnother(request.headers))) {
    return new Response(null, { status: 409, headers: { "cache-control": "private, no-store" } });
  }
  // Auth.js builds every link and cookie from the request's own URL.
  const url = new URL(`${pathname}${search}`, origin);
  const headers = new Headers(request.headers);
  headers.delete("x-forwarded-host");
  headers.delete("x-forwarded-proto");
  return Auth(
    new Request(url, {
      method: request.method,
      headers,
      body: request.body,
      // Node needs this to stream a request body.
      ...(request.body ? { duplex: "half" } : {}),
    } as RequestInit),
    authConfig(origin)
  );
}
