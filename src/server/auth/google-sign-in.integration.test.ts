import { drizzle } from "drizzle-orm/node-postgres";
import { UnsecuredJWT } from "jose";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import * as schema from "@/lib/db/schema";
import { accounts, deletedAccounts, users } from "@/lib/db/schema";
import { ownDatabase } from "@/test/scratch-database";
import { decodeSessionToken, encodeSessionToken, readSession } from "./session-cookie";

const origin = "http://localhost:3000";
const secret = "secret";
vi.mock("@/env.mjs", () => ({
  env: {
    NEXTAUTH_SECRET: "secret",
    NEXTAUTH_URL: "http://localhost:3000",
    GOOGLE_CLIENT_ID: "client",
    GOOGLE_CLIENT_SECRET: "secret",
    NODE_ENV: "production",
    DELETED_ACCOUNT_WIPE: true,
  },
}));
const target = vi.hoisted(() => ({ db: undefined as unknown }));
vi.mock("@/lib/db", () => ({
  db: new Proxy({}, {
    get: (_, key) => Reflect.get(target.db as object, key),
    getPrototypeOf: () => Reflect.getPrototypeOf(target.db as object),
  }),
}));
const { handleAuth } = await import("./config");

const NAME = "next-auth.session-token";
const TOKENS = { access_token: "google-access", refresh_token: "google-refresh" };
const issuer = "https://accounts.google.com";

/** Google, as far as Auth.js asks it. */
const google = async (input: RequestInfo | URL) => {
  const url = String(input instanceof Request ? input.url : input);
  if (url.includes("openid-configuration")) {
    return Response.json({
      issuer,
      authorization_endpoint: `${issuer}/o/oauth2/v2/auth`,
      token_endpoint: "https://oauth2.googleapis.com/token",
      userinfo_endpoint: "https://openidconnect.googleapis.com/v1/userinfo",
      jwks_uri: "https://www.googleapis.com/oauth2/v3/certs",
    });
  }
  if (url !== "https://oauth2.googleapis.com/token") throw new Error(`Not expected: ${url}`);
  const claims = { name: "Rita Fictional", email: "rita@sign-in.invalid", picture: null };
  const unsigned = new UnsecuredJWT(claims)
    .setIssuer(issuer)
    .setSubject("google-id-of-rita")
    .setAudience("client")
    .setIssuedAt()
    .setExpirationTime("1h")
    .encode();
  // Auth.js reads the claims and trusts the connection for the rest.
  const header = Buffer.from(JSON.stringify({ alg: "RS256" })).toString("base64url");
  const idToken = `${header}.${unsigned.split(".")[1]}.c2lnbmF0dXJl`;
  return Response.json({
    ...TOKENS,
    id_token: idToken,
    token_type: "Bearer",
    expires_in: 3600,
    scope: "openid email profile",
  });
};

/** A browser, as far as cookies go. */
function browser(cookies: Record<string, string> = {}) {
  const jar = new Map(Object.entries(cookies));
  const send = async (path: string, init: RequestInit = {}) => {
    const cookie = [...jar].map(([key, value]) => `${key}=${value}`).join("; ");
    const headers = { ...(init.headers as object), cookie };
    const response = await handleAuth(new Request(`${origin}${path}`, { ...init, headers }));
    for (const set of response.headers.getSetCookie()) {
      const [pair] = set.split(";");
      const at = pair.indexOf("=");
      if (/max-age=0/i.test(set) || at === pair.length - 1) jar.delete(pair.slice(0, at));
      else jar.set(pair.slice(0, at), pair.slice(at + 1));
    }
    return response;
  };
  const signIn = async () => {
    const { csrfToken } = await (await send("/api/auth/csrf")).json();
    const start = await send("/api/auth/signin/google", {
      method: "POST",
      headers: { "X-Auth-Return-Redirect": "1" },
      body: new URLSearchParams({ csrfToken, callbackUrl: `${origin}/` }),
    });
    const state = new URL((await start.json()).url).searchParams.get("state");
    const back = await send(
      `/api/auth/callback/google?code=c${state ? `&state=${state}` : ""}`
    );
    expect(back.headers.get("location")).toBe(`${origin}/`);
  };
  return {
    jar,
    signIn,
    session: async () => (await send("/api/auth/session")).json(),
    /** As a device does it for one account, which may not be the one of the cookie. */
    signOut: async (accountId: string) => {
      const { csrfToken } = await (await send("/api/auth/csrf")).json();
      await send("/api/auth/signout", {
        method: "POST",
        headers: { "X-Auth-Return-Redirect": "1", "x-account-id": accountId },
        body: new URLSearchParams({ csrfToken }),
      });
    },
    token: () => decodeSessionToken(jar.get(NAME)!, secret),
  };
}

describe.skipIf(!process.env.TEST_DATABASE_URL)("signing in with Google", () => {
  let own: Awaited<ReturnType<typeof ownDatabase>>;
  beforeAll(async () => {
    own = await ownDatabase(`google_sign_in_${process.pid}`);
    target.db = drizzle(own.pool, { schema });
  }, 60_000);
  afterAll(() => own?.remove());
  beforeEach(async () => {
    vi.stubGlobal("fetch", google);
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    await own.pool.query("truncate users, deleted_accounts cascade");
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("opens the account, and keeps none of Google's tokens", async () => {
    const { signIn, session, token } = browser();
    await signIn();
    const [account] = await own.db.select().from(accounts);
    expect(account).toMatchObject({
      provider: "google",
      providerAccountId: "google-id-of-rita",
      access_token: null,
      id_token: null,
      refresh_token: null,
    });
    expect((await session()).user).toMatchObject({
      id: account.userId,
      email: "rita@sign-in.invalid",
    });
    const claims = await token();
    expect(claims.userId).toBe(account.userId);
    expect(JSON.stringify(claims)).not.toContain("google-access");
  });

  it("finds the same account again, on another device and after signing in twice", async () => {
    const phone = browser();
    await phone.signIn();
    const first = (await phone.session()).user.id;
    await phone.signIn();
    const laptop = browser();
    await laptop.signIn();
    expect((await phone.session()).user.id).toBe(first);
    expect((await laptop.session()).user.id).toBe(first);
    expect(await own.db.select().from(users)).toHaveLength(1);
    expect(await own.db.select().from(accounts)).toHaveLength(1);
  });

  it("drops the token from a cookie of before, and nothing else of it", async () => {
    const [{ id }] = await own.db.insert(users).values({ name: "Old" }).returning();
    const before = { userId: id, sub: id, name: "Old", email: "old@sign-in.invalid" };
    const value = await encodeSessionToken({ ...before, accessToken: "google-access" }, secret);
    const { session, token } = browser({ [NAME]: value });
    expect((await session()).user.id).toBe(id);
    const claims = await token();
    expect(claims).toMatchObject(before);
    expect(claims).not.toHaveProperty("accessToken");
  });

  it("opens a new account for someone whose old one was deleted, whatever cookie is left", async () => {
    const device = browser();
    await device.signIn();
    const old = (await device.session()).user.id;
    const left = device.jar.get(NAME)!;
    await own.db.delete(users);
    await own.db.insert(deletedAccounts).values({ userId: old });

    await device.signIn();
    const next = (await device.session()).user.id;
    expect(next).not.toBe(old);
    expect((await own.db.select().from(users)).map(({ id }) => id)).toEqual([next]);
    // The old cookie still proves who it was for, and opens nothing.
    const headers = new Headers({ cookie: `${NAME}=${left}` });
    expect((await readSession(headers, { secret, url: origin }))?.user.id).toBe(old);
    const other = browser({ [NAME]: left });
    // A request that no page of the app hears must not use the answer up.
    for (let time = 1; time <= 3; time += 1) {
      expect(await other.session()).toEqual({ code: "ACCOUNT_DELETED", accountId: old });
      expect(other.jar.get(NAME)).toBe(left);
    }
    // The device forgets the old account late, when someone else is signed in there.
    await device.signOut(old);
    expect((await device.session()).user.id).toBe(next);
    await other.signOut(old);
    expect(other.jar.has(NAME)).toBe(false);
    expect(await other.session()).toBeNull();
  });

  it("ends every part of a long session cookie when a device forgets its account", async () => {
    const id = "ce000000-0000-4000-8000-000000000001";
    const value = await encodeSessionToken({ userId: id, sub: id, name: "Long" }, secret);
    await own.db.insert(deletedAccounts).values({ userId: id });
    const { jar, signOut, session } = browser({
      [`${NAME}.0`]: value.slice(0, 90),
      [`${NAME}.1`]: value.slice(90),
      theme: "dark",
    });
    expect((await session()).accountId).toBe(id);
    await signOut(id);
    expect([...jar.keys()].filter((key) => key.startsWith(NAME))).toEqual([]);
    expect(jar.get("theme")).toBe("dark");
  });

  // Auth.js would link the Google account to whomever the cookie names.
  it("opens a new account for a removed coach, whatever cookie is left", async () => {
    const device = browser();
    await device.signIn();
    const old = (await device.session()).user.id;
    await own.db.delete(accounts);
    await own.db.update(users).set({ name: null, email: null, removedAt: new Date() });

    await device.signIn();
    const next = (await device.session())?.user.id;
    expect(next).toEqual(expect.any(String));
    expect(next).not.toBe(old);
    expect((await own.db.select().from(accounts)).map(({ userId }) => userId)).toEqual([next]);
  });
});
