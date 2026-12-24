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
const { authConfig } = await import("./config");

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
