import { Auth, type AuthConfig } from "@auth/core";
import Google from "@auth/core/providers/google";
import { DrizzleAdapter } from "@auth/drizzle-adapter";

import { db } from "@/lib/db";
import { users, accounts, sessions, verificationTokens } from "@/lib/db/schema";
import { env } from "@/env.mjs";
import { describeForLog } from "@/server/api/log-error";
import {
  decodeSessionToken,
  encodeSessionToken,
  publicOrigin,
  SESSION_MAX_AGE_S,
  sessionCookieName,
  usesSecureCookies,
} from "./session-cookie";

export const AUTH_BASE_PATH = "/api/auth";

export function authConfig(origin: string): AuthConfig {
  return {
    basePath: AUTH_BASE_PATH,
    secret: env.NEXTAUTH_SECRET,
    // `origin` comes from Vercel's proxy or our own settings.
    trustHost: true,
    useSecureCookies: usesSecureCookies(origin),
    cookies: { sessionToken: { name: sessionCookieName(origin) } },
    adapter: DrizzleAdapter(db, {
      usersTable: users,
      accountsTable: accounts,
      sessionsTable: sessions,
      verificationTokensTable: verificationTokens,
    }),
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
        // Persist the OAuth access_token and user id right after signing in.
        if (account && user) {
          token.accessToken = account.access_token;
          token.userId = user.id;
        }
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

export function handleAuth(request: Request): Promise<Response> {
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
    return Promise.resolve(Response.redirect(page));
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
