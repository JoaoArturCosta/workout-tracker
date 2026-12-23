import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { deleteLegacyCaches } from "./app-update";

const DAY_MS = 24 * 60 * 60 * 1000;
let names: string[];
let stored: string[];

describe("deleteLegacyCaches", () => {
  beforeEach(() => {
    const local = new Map<string, string>();
    stored = ["/assets/index-abc.js", "/app-shell/build-1"];
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => local.get(key) ?? null,
      setItem: (key: string, value: string) => void local.set(key, value),
      removeItem: (key: string) => void local.delete(key),
    });
    vi.stubGlobal("caches", {
      keys: async () => names,
      open: async (name: string) => ({
        keys: async () =>
          (name.startsWith("workout-tracker-") ? stored : ["/"]).map(
            (path) => ({ url: `https://workouts.test${path}` })
          ),
      }),
      delete: async (name: string) => {
        names = names.filter((other) => other !== name);
        return true;
      },
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("keeps all of the older app until this one is stored completely", async () => {
    const legacy = ["others", "start-url", "static-js-assets"];
    names = [...legacy];
    await deleteLegacyCaches(1_000);
    expect(names).toEqual(legacy);

    // An install that stopped halfway.
    const current = "workout-tracker-precache-v2-https://workouts.test/";
    stored = ["/assets/index-abc.js"];
    names = [current, ...legacy];
    await deleteLegacyCaches(1_000 + 2 * DAY_MS);
    expect(names).toEqual([current, ...legacy]);

    stored.push("/app-shell/build-1");
    await deleteLegacyCaches(1_000 + 2 * DAY_MS);
    expect(names).toEqual([current, "static-js-assets"]);
  });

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
