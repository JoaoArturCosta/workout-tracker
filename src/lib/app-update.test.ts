import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { deleteLegacyCaches } from "./app-update";

const DAY_MS = 24 * 60 * 60 * 1000;
let names: string[];

describe("deleteLegacyCaches", () => {
  beforeEach(() => {
    const stored = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => void stored.set(key, value),
      removeItem: (key: string) => void stored.delete(key),
    });
    vi.stubGlobal("caches", {
      keys: async () => names,
      delete: async (name: string) => {
        names = names.filter((other) => other !== name);
        return true;
      },
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("keeps the older app's scripts for a day, and nothing else of it", async () => {
    const current = "workout-tracker-precache-v2-https://workouts.test/";
    const code = [
      "workbox-precache-v2-https://workouts.test/",
      "static-js-assets",
      "static-style-assets",
    ];
    names = [current, ...code, "others", "apis", "start-url", "google-fonts"];
    await deleteLegacyCaches(1_000);
    expect(names).toEqual([current, ...code]);
    await deleteLegacyCaches(1_000 + DAY_MS - 1);
    expect(names).toEqual([current, ...code]);
    await deleteLegacyCaches(1_000 + DAY_MS);
    expect(names).toEqual([current]);
  });
});
