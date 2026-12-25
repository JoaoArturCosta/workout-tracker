// @vitest-environment node
import { drizzle } from "drizzle-orm/pg-proxy";
import { afterEach, expect, it, vi } from "vitest";

import {
  encodeSessionToken,
  sessionCookieName,
} from "@/server/auth/session-cookie";

const settings = vi.hoisted(() => ({
  NEXTAUTH_SECRET: "secret",
  NEXTAUTH_URL: "https://workouts.test",
  NODE_ENV: "test",
}));
const query = vi.hoisted(() => vi.fn());
vi.mock("@/env.mjs", () => ({ env: settings }));
vi.mock("@/lib/db", () => ({ db: drizzle(query) }));

const { Route } = await import("@/routes/api/trpc/$");
const { GET, POST } = (
  Route.options as unknown as {
    server: {
      handlers: Record<
        "GET" | "POST",
        (context: { request: Request }) => Promise<Response>
      >;
    };
  }
).server.handlers;

const cookie = `${sessionCookieName(settings.NEXTAUTH_URL)}=${await encodeSessionToken(
  { userId: "80000000-0000-4000-8000-000000000001" },
  settings.NEXTAUTH_SECRET
)}`;

const read = (path: string, headers: HeadersInit = { cookie }) =>
  GET({
    request: new Request(`https://workouts.test/api/trpc/${path}`, { headers }),
  });
const change = (path: string, body: unknown) =>
  POST({
    request: new Request(`https://workouts.test/api/trpc/${path}`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  });

const saved = () =>
  query.mockResolvedValue({ rows: [["pt-PT", "Europe/Lisbon"]] });
const broken = () => query.mockRejectedValue(new Error("no connection"));

afterEach(() => {
  vi.restoreAllMocks();
  query.mockReset();
});

it.each([
  ["a query", 200, () => read("preferences.get")],
  [
    "a batch of queries",
    200,
    () => read("preferences.get,preferences.get?batch=1&input=%7B%7D"),
  ],
  [
    "a batch that fails in part",
    207,
    () => read("preferences.get,no.such?batch=1&input=%7B%7D"),
  ],
  [
    "a streamed batch",
    200,
    () =>
      read("preferences.get?batch=1&input=%7B%7D", {
        cookie,
        "trpc-accept": "application/jsonl",
      }),
  ],
  [
    "a mutation",
    200,
    () => change("preferences.setLocale", { locale: "pt-PT" }),
  ],
  [
    "a batch of mutations",
    200,
    () =>
      change("preferences.setLocale?batch=1", { 0: { locale: "pt-PT" } }),
  ],
  ["a signed-out query", 401, () => read("preferences.get", {})],
  [
    "a query meant for another account",
    401,
    () => read("preferences.get", { cookie, "x-account-id": "another" }),
  ],
  [
    "a failed input check",
    400,
    () => change("preferences.setLocale", { locale: "nowhere" }),
  ],
  ["an unknown procedure", 404, () => read("no.such")],
  [
    "a server error",
    500,
    () => {
      broken();
      return read("preferences.get");
    },
  ],
])("tells the browser not to keep %s", async (_name, status, send) => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  saved();
  const response = await send();
  expect(response.status).toBe(status);
  expect(response.headers.get("cache-control")).toBe(
    "private, no-cache, no-store"
  );
  expect(await response.text()).not.toBe("");
});
