// @vitest-environment node
import { Auth } from "@auth/core";
import { afterEach, describe, expect, it, vi } from "vitest";

// Made by next-auth 4.24.11 itself; `big` is long enough to be split.
import tokens from "@/test/fixtures/next-auth-v4-tokens.json";
import {
  decodeSessionToken,
  encodeSessionToken,
  publicOrigin,
  readSession,
  sessionCookieName,
} from "./session-cookie";

vi.mock("@/lib/db", () => ({ db: {} }));
vi.mock("@auth/drizzle-adapter", () => ({ DrizzleAdapter: () => undefined }));
vi.mock("@/env.mjs", () => ({
  env: {
    NEXTAUTH_SECRET: tokens.secret,
    NEXTAUTH_URL: "https://workouts.test",
    GOOGLE_CLIENT_ID: "id",
    GOOGLE_CLIENT_SECRET: "secret",
    NODE_ENV: "test",
  },
}));
const { authConfig, handleAuth } = await import("./config");

const CHUNK = 4096 - 163;
/** The cookies that next-auth 4 sets for a token. */
function v4Cookies(name: string, token: string): string {
  if (token.length <= CHUNK) return `${name}=${token}`;
  return Array.from(
    { length: Math.ceil(token.length / CHUNK) },
    (_, index) =>
      `${name}.${index}=${token.slice(index * CHUNK, (index + 1) * CHUNK)}`
  )
    .reverse() // Browsers promise no order.
    .join("; ");
}

const origins = ["http://localhost:3000", "https://workouts.test"];
const cases = origins.flatMap((origin) =>
  (["small", "big"] as const).map((size) => ({ origin, size }))
);

afterEach(() => vi.unstubAllEnvs());

describe("a cookie of the older app", () => {
  it("has the names that next-auth 4 uses", () => {
    expect(origins.map(sessionCookieName)).toEqual([
      "next-auth.session-token",
      "__Secure-next-auth.session-token",
    ]);
  });

  it.each(cases)("signs in to the API ($origin, $size)", async (test) => {
    const cookie = v4Cookies(sessionCookieName(test.origin), tokens[test.size]);
    const session = await readSession(
      new Headers({ cookie: `other=1; ${cookie}` }),
      { secret: tokens.secret, url: test.origin }
    );
    expect(session?.user).toEqual({
      id: "fixture-user",
      name: "Fixture Athlete",
      email: "fixture@example.test",
      image: null,
    });
  });

  it.each(cases)("is renewed, not deleted ($origin, $size)", async (test) => {
    const name = sessionCookieName(test.origin);
    const response = await Auth(
      new Request(`${test.origin}/api/auth/session`, {
        headers: { cookie: v4Cookies(name, tokens[test.size]) },
      }),
      authConfig(test.origin)
    );
    const body = await response.json();
    expect(body.user.id).toBe("fixture-user");
    expect(body).not.toHaveProperty("accessToken");

    const kept = response.headers
      .getSetCookie()
      .filter((cookie) => cookie.includes("session-token"))
      .filter((cookie) => !/max-age=0/i.test(cookie));
    expect(kept.length).toBeGreaterThan(0);
    for (const cookie of kept) {
      expect(cookie.startsWith(name)).toBe(true);
      expect(/; secure/i.test(cookie)).toBe(test.origin.startsWith("https"));
      expect(cookie).toMatch(/; httponly/i);
    }
    const renewed = kept.map((cookie) => cookie.split(";")[0]).join("; ");
    const session = await readSession(new Headers({ cookie: renewed }), {
      secret: tokens.secret,
      url: test.origin,
    });
    expect(session?.user.id).toBe("fixture-user");
  });
});

describe("readSession", () => {
  const read = (cookie: string, secret = tokens.secret) =>
    readSession(new Headers({ cookie }), { secret, url: origins[0] });
  const name = sessionCookieName(origins[0]);

  it("is signed out without a cookie, or with one it can't trust", async () => {
    const expired = await encodeSessionToken({ userId: "u" }, "s", -60);
    expect(await read("")).toBeNull();
    expect(await read(`${name}=nonsense`)).toBeNull();
    expect(await read(`${name}=${tokens.small}`, "other secret")).toBeNull();
    expect(await read(`${name}=${expired}`, "s")).toBeNull();
  });
});

describe("encodeSessionToken", () => {
  it("writes what next-auth 4 reads after a rollback", async () => {
    const token = await encodeSessionToken({ userId: "u" }, "s");
    const header = JSON.parse(
      Buffer.from(token.split(".")[0], "base64url").toString()
    );
    expect(header).toEqual({ alg: "dir", enc: "A256GCM" });
    const claims = await decodeSessionToken(token, "s");
    expect(claims.exp! - claims.iat!).toBe(30 * 24 * 60 * 60);
    expect(claims.jti).toBeTruthy();
  });
});

describe("handleAuth", () => {
  it("uses the public address behind a proxy", async () => {
    const response = await handleAuth(
      new Request("http://127.0.0.1:8080/api/auth/providers")
    );
    expect((await response.json()).google.callbackUrl).toBe(
      "https://workouts.test/api/auth/callback/google"
    );
  });

  it("trusts forwarded addresses only on Vercel", () => {
    const headers = new Headers({
      "x-forwarded-host": "preview.test",
      "x-forwarded-proto": "https",
    });
    expect(publicOrigin(headers, origins[1])).toBe("https://workouts.test");
    vi.stubEnv("VERCEL", "1");
    expect(publicOrigin(headers, origins[1])).toBe("https://preview.test");
  });

  it("starts a Google sign-in from its own page", async () => {
    const page = await handleAuth(
      new Request("http://127.0.0.1/api/auth/signin?callbackUrl=%2Fsessions")
    );
    const html = await page.text();
    expect(page.status).toBe(200);
    expect(html).toContain("Google");
    expect(html).toContain("https://workouts.test/api/auth/signin/google");
  });
});
