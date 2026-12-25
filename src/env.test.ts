// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";

// A developer's .env.local must not decide the result.
vi.mock("dotenv", () => ({ config: () => ({}) }));

const ALERT_KEYS = [
  "QSTASH_TOKEN",
  "QSTASH_CURRENT_SIGNING_KEY",
  "QSTASH_NEXT_SIGNING_KEY",
  "NEXT_PUBLIC_VAPID_PUBLIC_KEY",
  "VAPID_PRIVATE_KEY",
  "VAPID_SUBJECT",
  "APP_URL",
];

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("DATABASE_URL", "postgres://test@localhost/test");
  vi.stubEnv("NEXTAUTH_SECRET", "secret");
  vi.stubEnv("NEXTAUTH_URL", "https://workouts.test");
  vi.stubEnv("GOOGLE_CLIENT_ID", "id");
  vi.stubEnv("GOOGLE_CLIENT_SECRET", "secret");
  vi.stubEnv("NODE_ENV", "production");
  for (const key of ALERT_KEYS) vi.stubEnv(key, undefined);
});
afterEach(() => vi.unstubAllEnvs());

it.each(["production", undefined])(
  "refuses production without alert settings (VERCEL_ENV %s)",
  async (vercelEnv) => {
    vi.stubEnv("VERCEL_ENV", vercelEnv);
    await expect(import("./env.mjs")).rejects.toThrow("QSTASH_TOKEN is required");
  }
);

it("lets a Vercel preview run without alert settings", async () => {
  vi.stubEnv("VERCEL_ENV", "preview");
  const { env } = await import("./env.mjs");
  expect(env.QSTASH_TOKEN).toBeUndefined();
});

it("still needs the other settings on a preview", async () => {
  vi.stubEnv("VERCEL_ENV", "preview");
  vi.stubEnv("DATABASE_URL", undefined);
  await expect(import("./env.mjs")).rejects.toThrow("DATABASE_URL");
});

// docs/runbooks/account-deletion.md tells an operator the same.
it.each([
  [undefined, true],
  ["", true],
  ["on", true],
  ["off", false],
  ["Off", false],
  ["ON", false],
  ["false", false],
  [" on", false],
])("reads DELETED_ACCOUNT_WIPE as %j to be %s", async (value, on) => {
  vi.stubEnv("VERCEL_ENV", "preview");
  vi.stubEnv("DELETED_ACCOUNT_WIPE", value);
  const { env } = await import("./env.mjs");
  expect(env.DELETED_ACCOUNT_WIPE).toBe(on);
});
