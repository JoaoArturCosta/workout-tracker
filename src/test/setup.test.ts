import { Client } from "@upstash/qstash";
import { afterEach, expect, it, vi } from "vitest";

afterEach(() => vi.unstubAllGlobals());

// A token in the shell once made the tests publish to the real service.
it("keeps every test away from QStash", async () => {
  expect(process.env.QSTASH_TOKEN).toBeUndefined();
  // Replaced, so that this test itself sends nothing when the setup is wrong.
  const fetch = vi.fn<typeof globalThis.fetch>().mockRejectedValue(new Error("not sent"));
  vi.stubGlobal("fetch", fetch);
  // `.env.local` can still bring a token, and a region with an address of its own.
  const client = new Client({ token: "invented", retry: false });
  await client.publishJSON({ url: "https://workouts.test", body: {} }).catch(() => {});
  expect(fetch).toHaveBeenCalled();
  for (const [url] of fetch.mock.calls) expect(String(url)).toMatch(/^http:\/\/127\.0\.0\.1:1\//);
});
