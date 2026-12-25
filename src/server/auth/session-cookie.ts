import { hkdfSync } from "node:crypto";

import { EncryptJWT, jwtDecrypt, type JWTPayload } from "jose";

/**
 * The session cookie of NextAuth v4, which this app used before. Its name,
 * chunks and encryption must not change: people stay signed in through a
 * deploy, and through a rollback to the older app.
 *
 * The auth route and the API both use these definitions. A mismatch would make
 * the auth route delete a good cookie.
 */

export const SESSION_MAX_AGE_S = 30 * 24 * 60 * 60;

export interface SessionToken extends JWTPayload {
  userId?: string;
  accessToken?: string;
  name?: string | null;
  email?: string | null;
  picture?: string | null;
}

/** The signed-in account, as `/api/auth/session` returns it. */
export interface Session {
  user: {
    id: string;
    name?: string | null;
    email?: string | null;
    image?: string | null;
  };
  expires: string;
}

/** What `/api/auth/session` returns instead when a deletion record names the account. */
export interface DeletedSession {
  code: "ACCOUNT_DELETED";
  accountId: string;
}

/** The origin people see. Vercel's proxy knows it; elsewhere it is set. */
export function publicOrigin(headers: Headers, configuredUrl: string): string {
  const host = headers.get("x-forwarded-host") ?? headers.get("host");
  if (process.env.VERCEL && host) {
    const protocol = headers.get("x-forwarded-proto")?.split(",")[0] ?? "https";
    return `${protocol}://${host}`;
  }
  return new URL(configuredUrl).origin;
}

export const usesSecureCookies = (origin: string) =>
  origin.startsWith("https://");

export const sessionCookieName = (origin: string) =>
  `${usesSecureCookies(origin) ? "__Secure-" : ""}next-auth.session-token`;

const encryptionKey = (secret: string) =>
  new Uint8Array(
    hkdfSync("sha256", secret, "", "NextAuth.js Generated Encryption Key", 32)
  );

export function encodeSessionToken(
  token: SessionToken,
  secret: string,
  maxAge = SESSION_MAX_AGE_S
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return new EncryptJWT(token)
    .setProtectedHeader({ alg: "dir", enc: "A256GCM" })
    .setIssuedAt(now)
    .setExpirationTime(now + maxAge)
    .setJti(crypto.randomUUID())
    .encrypt(encryptionKey(secret));
}

/** Rejects a token that is damaged, expired or made with another secret. */
export async function decodeSessionToken(
  token: string,
  secret: string
): Promise<SessionToken> {
  const { payload } = await jwtDecrypt(token, encryptionKey(secret), {
    clockTolerance: 15,
  });
  return payload;
}

/** The session cookie of a request. A long one is split over `name.0`, `name.1`, … */
function cookieParts(header: string | null, name: string) {
  const parts: Array<{ key: string; index: number; value: string }> = [];
  for (const part of (header ?? "").split(";")) {
    const split = part.indexOf("=");
    if (split < 0) continue;
    const key = part.slice(0, split).trim();
    const value = part.slice(split + 1).trim();
    const suffix = key.startsWith(`${name}.`) && key.slice(name.length + 1);
    if (key === name) parts.push({ key, index: -1, value });
    else if (suffix && /^\d+$/.test(suffix)) {
      parts.push({ key, index: Number(suffix), value });
    }
  }
  return parts;
}

function readCookie(header: string | null, name: string): string | null {
  const parts = cookieParts(header, name);
  const whole = parts.find(({ index }) => index < 0);
  if (whole) return whole.value || null;
  parts.sort((left, right) => left.index - right.index);
  return parts.map(({ value }) => value).join("") || null;
}

/** The `set-cookie` headers that remove every part of the session a request sent. */
export function clearedSessionCookies(headers: Headers, origin: string): string[] {
  const secure = usesSecureCookies(origin) ? "; Secure" : "";
  return cookieParts(headers.get("cookie"), sessionCookieName(origin)).map(
    ({ key }) => `${key}=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax${secure}`
  );
}

/** Who sent the request, or null when signed out. Never changes the cookie. */
export async function readSession(
  headers: Headers,
  options: { secret: string; url: string }
): Promise<Session | null> {
  const name = sessionCookieName(publicOrigin(headers, options.url));
  const value = readCookie(headers.get("cookie"), name);
  if (!value) return null;
  const token = await decodeSessionToken(value, options.secret).catch(
    () => null
  );
  if (!token?.userId) return null;
  return {
    user: {
      id: token.userId,
      name: token.name,
      email: token.email,
      image: token.picture,
    },
    expires: new Date((token.exp ?? 0) * 1000).toISOString(),
  };
}
