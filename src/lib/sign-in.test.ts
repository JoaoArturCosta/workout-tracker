import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { signIn } from "./session-client";

const GOOGLE = "https://accounts.google.com/o/oauth2/v2/auth?client_id=id";
const page = "https://workouts.test/invite/token";
const assign = vi.fn();
const post = vi.fn<(init: RequestInit) => Response>(() => Response.json({ url: GOOGLE }));

const openAt = (href: string) =>
  vi.stubGlobal("location", Object.assign(new URL(href), { assign }));
const sent = () => {
  const init = post.mock.calls[0][0];
  const body = init.body as URLSearchParams;
  return {
    csrfToken: body.get("csrfToken"),
    callbackUrl: body.get("callbackUrl"),
    answersInJson: new Headers(init.headers).get("X-Auth-Return-Redirect"),
  };
};

beforeEach(() => {
  vi.clearAllMocks();
  openAt(page);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      if (url === "/api/auth/csrf") return Response.json({ csrfToken: "t" });
      if (url === "/api/auth/signin/google" && init.method === "POST") return post(init);
      throw new Error(`Unexpected request to ${url}`);
    })
  );
});
afterEach(() => vi.unstubAllGlobals());

it("goes to Google, which returns to this page", async () => {
  expect(await signIn()).toBe(true);
  expect(sent()).toEqual({ csrfToken: "t", callbackUrl: page, answersInJson: "1" });
  expect(assign).toHaveBeenCalledExactlyOnceWith(GOOGLE);
});

it("keeps the language picked here on the way back", async () => {
  openAt("https://workouts.test/sign-in?error=OAuthCallbackError&lang=pt-PT");
  await signIn("/");
  expect(sent().callbackUrl).toBe("https://workouts.test/?lang=pt-PT");
});

it.each([
  // Auth.js answers a refused sign-in with 200 and its own page.
  ["refused", () => Response.json({ url: "https://workouts.test/api/auth/signin?error=X" })],
  ["failing", () => new Response("down", { status: 500 })],
  ["not in JSON", () => new Response("<html>")],
  ["without an address", () => Response.json({})],
  ["not there", () => Promise.reject(new TypeError("Failed to fetch"))],
])("stays here when the answer is %s", async (_name, answer) => {
  post.mockImplementationOnce(answer as never);
  expect(await signIn()).toBe(false);
  expect(assign).not.toHaveBeenCalled();
});
