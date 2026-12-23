import { Auth, type AuthConfig } from "@auth/core";
import Google from "@auth/core/providers/google";
import { DrizzleAdapter } from "@auth/drizzle-adapter";

import { db } from "@/lib/db";
import { users, accounts, sessions, verificationTokens } from "@/lib/db/schema";
import { env } from "@/env.mjs";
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
      signIn({ user }) {
        console.log(`User ${user.email} signed in`);
      },
      signOut() {
        console.log("User signed out");
      },
    },
    debug: env.NODE_ENV === "development",
  };
}

export function handleAuth(request: Request): Promise<Response> {
  const origin = publicOrigin(request.headers, env.NEXTAUTH_URL);
  // Auth.js builds every link and cookie from the request's own URL.
  const { pathname, search } = new URL(request.url);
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
