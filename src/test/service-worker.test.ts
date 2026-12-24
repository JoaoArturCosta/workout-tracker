// @vitest-environment node
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { generateSW } from "workbox-build";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { fingerprintWorker } from "@/components/push/worker-fingerprint";
import { ALERT_WORKER, serviceWorkerOptions } from "../../build/service-worker-plugin";

const read = (path: string) => readFileSync(path, "utf8");

describe("generated service worker", () => {
  let dir: string;
  let sw: string;
  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "workout-tracker-sw-"));
    mkdirSync(join(dir, "assets"));
    writeFileSync(join(dir, "assets/index-abc.js"), "");
    writeFileSync(join(dir, "assets/inter-latin-wght-normal-a.woff2"), "");
    writeFileSync(join(dir, "assets/inter-greek-wght-normal-a.woff2"), "");
    const { warnings } = await generateSW(serviceWorkerOptions(dir, "build-1"));
    expect(warnings).toEqual([]);
    sw = read(join(dir, "sw.js"));
  });
  afterAll(() => rmSync(dir, { recursive: true }));

  it("stores the app and the shell of its own build", () => {
    expect(sw).toContain('"/app-shell/build-1"');
    expect(sw).toContain('"/assets/index-abc.js"');
    expect(sw).toContain('"/assets/inter-latin-wght-normal-a.woff2"');
    expect(sw).not.toContain("inter-greek");
  });

  it("stores the shell last, as the sign that the app is complete", () => {
    const urls = [...sw.matchAll(/\burl: ?"([^"]+)"/g)].map(([, url]) => url);
    expect(urls).toContain("/assets/index-abc.js");
    expect(urls.at(-1)).toBe("/app-shell/build-1");
  });

  it("keeps the alert setup of devices that have it", async () => {
    // The server compares this value with the one saved during setup.
    const worker = read(`public/${ALERT_WORKER}`);
    const fingerprint = await fingerprintWorker(
      {
        active: { scriptURL: "https://workouts.test/sw.js" },
      } as ServiceWorkerRegistration,
      async (url) => new Response(String(url).endsWith("/sw.js") ? sw : worker)
    );
    expect(fingerprint).toBe(
      createHash("sha256").update(worker).digest("hex").slice(0, 32)
    );
    expect(fingerprint).toBe("70b8cfb03279a115361a1b294c244226");
  });

  it("stays out of API requests and API pages", () => {
    const { navigateFallbackDenylist, runtimeCaching } =
      serviceWorkerOptions("dir", "build-1");
    const denied = (path: string) =>
      navigateFallbackDenylist!.some((pattern) => pattern.test(path));
    expect(denied("/api/auth/signin?callbackUrl=%2F")).toBe(true);
    expect(denied("/icons/icon-192x192.png")).toBe(true);
    expect(denied("/sessions/8c1a?set=1")).toBe(false);
    expect(denied("/")).toBe(false);

    // Not even passed through: see the comment at runtimeCaching.
    for (const { urlPattern } of runtimeCaching!) {
      expect(urlPattern).toBeInstanceOf(RegExp);
      expect((urlPattern as RegExp).test("https://w.test/api/auth/session")).toBe(false);
    }
  });
});
