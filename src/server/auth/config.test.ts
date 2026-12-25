// @vitest-environment node
import { inspect } from "node:util";

import { Auth, skipCSRFCheck } from "@auth/core";
import { AdapterError, EventError, InvalidCallbackUrl } from "@auth/core/errors";
import type { EmailConfig } from "@auth/core/providers/email";
import { DrizzleQueryError } from "drizzle-orm/errors";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const email = "rita.fictional@example.invalid";

vi.mock("@/env.mjs", () => ({
  env: {
    NEXTAUTH_SECRET: "secret",
    NEXTAUTH_URL: "https://workouts.test",
    GOOGLE_CLIENT_ID: "id",
    GOOGLE_CLIENT_SECRET: "secret",
    NODE_ENV: "production",
  },
}));
// Postgres repeats the value it refused in its message and its detail.
vi.mock("@/lib/db", async () => {
  const { drizzle } = await import("drizzle-orm/node-postgres");
  const client = {
    query: () =>
      Promise.reject(
        Object.assign(new Error(`bad value: ${email}`), {
          severity: "ERROR",
          code: "22001",
          detail: `Failing row contains (${email}).`,
        })
      ),
  };
  return { db: drizzle(client as never) };
});
const { authConfig, handleAuth } = await import("./config");

const origin = "https://workouts.test";
const spies = () => [
  vi.spyOn(console, "error").mockImplementation(() => {}),
  vi.spyOn(console, "warn").mockImplementation(() => {}),
  vi.spyOn(console, "log").mockImplementation(() => {}),
];
let output: ReturnType<typeof spies>;
beforeEach(() => {
  output = spies();
});
afterEach(() => {
  vi.restoreAllMocks();
});
/** Everything the console would print, also from nested errors. */
const printed = () =>
  output
    .flatMap((spy) => spy.mock.calls.flat())
    .map((part) => inspect(part, { depth: 10 }))
    .join("\n");

it("logs a failed sign-in query without the email", async () => {
  // Signing in by email is the shortest way through Auth.js to the adapter.
  const byEmail: EmailConfig = {
    id: "email",
    type: "email",
    name: "Email",
    sendVerificationRequest: async () => {},
  };
  await Auth(
    new Request(`${origin}/api/auth/signin/email`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ email }),
    }),
    { ...authConfig(origin), providers: [byEmail], skipCSRFCheck }
  );

  const [errors] = output;
  expect(errors).toHaveBeenCalledWith("Sign-in failed", {
    type: "AdapterError",
    name: "Error",
    sqlState: "22001",
    constraint: null,
    query: expect.stringContaining('from "users"'),
  });
  expect(printed()).not.toContain(email);
});

it("finds the failed query under every layer Auth.js puts around it", () => {
  const query = new DrizzleQueryError("select $1", [email], new Error(email));
  // Auth.js passes errors here, although its types say string.
  const error = new EventError(new AdapterError(query as never) as never);
  authConfig(origin).logger?.error?.(error);

  const [errors] = output;
  expect(errors).toHaveBeenCalledWith(
    "Sign-in failed",
    expect.objectContaining({ type: "EventError", query: "select $1" })
  );
  expect(printed()).not.toContain(email);
});

it("still says what went wrong when no query failed", () => {
  authConfig(origin).logger?.error?.(new InvalidCallbackUrl("Not our address"));

  const [errors] = output;
  expect(errors).toHaveBeenCalledWith("Sign-in failed", {
    type: "InvalidCallbackUrl",
    errors: [
      expect.objectContaining({
        name: "InvalidCallbackUrl",
        message: expect.stringContaining("Not our address"),
      }),
    ],
  });
});

it("logs nothing about who signed in", async () => {
  await authConfig(origin).events?.signIn?.({
    user: { id: "u", email },
    account: null,
  });
  expect(printed()).not.toContain(email);
});

const ask = (path: string, init?: RequestInit) =>
  handleAuth(new Request(`${origin}${path}`, init));

/** What the app sends to sign in. */
async function startGoogle(callbackUrl: string) {
  const csrf = await ask("/api/auth/csrf");
  const { csrfToken } = (await csrf.json()) as { csrfToken: string };
  const cookies = csrf.headers.getSetCookie().map((cookie) => cookie.split(";")[0]);
  // Without the default address to return to, which a browser would send too.
  const token = cookies.filter((cookie) => cookie.includes("csrf-token"));
  return ask("/api/auth/signin/google", {
    method: "POST",
    headers: { cookie: token.join("; "), "X-Auth-Return-Redirect": "1" },
    body: new URLSearchParams({ csrfToken, callbackUrl }),
  });
}
const callbackOf = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((cookie) => cookie.match(/callback-url=([^;]*)/)?.[1])
    .filter((value) => value !== undefined)
    .map(decodeURIComponent)
    .at(-1);

it("answers a sign-in with Google's address and keeps where to return", async () => {
  vi.stubGlobal("fetch", async () =>
    Response.json({
      issuer: "https://accounts.google.com",
      authorization_endpoint: "https://accounts.google.com/o/oauth2/v2/auth",
    })
  );
  const response = await startGoogle(`${origin}/invite/token?lang=pt-PT`);
  const { url } = (await response.json()) as { url: string };
  expect(new URL(url).host).toBe("accounts.google.com");
  expect(new URL(url).searchParams.get("redirect_uri")).toBe(
    `${origin}/api/auth/callback/google`
  );
  expect(callbackOf(response)).toBe(`${origin}/invite/token?lang=pt-PT`);

  const foreign = await startGoogle("https://evil.invalid/");
  expect(callbackOf(foreign)).toBe(origin);
  vi.unstubAllGlobals();
});

it("answers a sign-in without its token with an error in the address", async () => {
  const response = await ask("/api/auth/signin/google", {
    method: "POST",
    headers: { "X-Auth-Return-Redirect": "1" },
    body: new URLSearchParams({ csrfToken: "wrong" }),
  });
  const { url } = (await response.json()) as { url: string };
  expect(new URL(url).searchParams.get("error")).toBe("MissingCSRF");
});

it.each([
  ["/api/auth/signin?error=OAuthCallbackError", "/sign-in?error=OAuthCallbackError"],
  ["/api/auth/signin?error=a%26b&callbackUrl=https://evil.invalid", "/sign-in?error=a%26b"],
  ["/api/auth/error?error=AccessDenied", "/sign-in?error=AccessDenied"],
  ["/api/auth/error", "/sign-in?error=unknown"],
])("shows our own page instead of %s", async (path, page) => {
  const response = await ask(path);
  expect(response.status).toBe(302);
  expect(response.headers.get("location")).toBe(`${origin}${page}`);
});

it("leaves the page that older versions of the app open", async () => {
  const response = await ask("/api/auth/signin?callbackUrl=%2Fprogress");
  expect(response.status).toBe(200);
  expect(await response.text()).toContain("Sign in with Google");
});
