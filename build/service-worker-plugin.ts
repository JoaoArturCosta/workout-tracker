import { generateSW, type GenerateSWOptions } from "workbox-build";
import type { Plugin } from "vite";

import { CACHE_PREFIX, SHELL_PATH } from "../src/lib/app-update.ts";

/**
 * Handles push alerts. Its bytes are frozen: the server ties each device's
 * alert setup to their hash, and it must stay the only imported script (see
 * src/components/push/worker-fingerprint.ts). worker/index.ts says how to
 * replace it.
 */
export const ALERT_WORKER = "worker-e6b3f9a82c69.js";

export function serviceWorkerOptions(
  clientDir: string,
  buildId: string
): GenerateSWOptions {
  const shell = `${SHELL_PATH}${buildId}`;
  return {
    swDest: `${clientDir}/sw.js`,
    globDirectory: clientDir,
    globPatterns: ["assets/**/*"],
    // The browser fetches other alphabets only for text that needs them.
    globIgnores: ["assets/inter-{cyrillic,greek,latin-ext,vietnamese}*"],
    dontCacheBustURLsMatching: /^assets\//,
    modifyURLPrefix: { "assets/": "/assets/" },
    additionalManifestEntries: [
      // Copied to the client directory later, so not found there yet.
      ...["manifest.json", "favicon.ico", "icons/icon-192x192.png"].map(
        (file) => ({ url: `/${file}`, revision: buildId })
      ),
      // Last: files are stored in this order, and a stored shell tells
      // deleteLegacyCaches that the app is complete.
      { url: shell, revision: null },
    ],
    cacheId: CACHE_PREFIX.slice(0, -1),
    inlineWorkboxRuntime: true,
    sourcemap: false,
    skipWaiting: true,
    clientsClaim: true,
    importScripts: [ALERT_WORKER],
    navigateFallback: shell,
    // API pages such as sign-in, and files.
    navigateFallbackDenylist: [/^\/api(?:\/|$)/, /\/[^/?]+\.[^/?]+(?:\?|$)/],
    // Nothing for /api: the browser must send those requests itself. A request
    // that a page gives up on lives on in a worker, and signing out relies on
    // stopping a slow session check.
    runtimeCaching: [
      {
        // For tabs opened before the app moved off Next.js. Its worker's
        // caches still hold their scripts; the server no longer has them.
        urlPattern: /\/_next\/static\//,
        handler: async ({ request }) =>
          (await caches.match(request, { ignoreSearch: true })) ??
          fetch(request),
      },
    ],
  };
}

/** Writes /sw.js next to the client files, before Nitro lists them. */
export function serviceWorker(buildId: string): Plugin {
  return {
    name: "workout-tracker:service-worker",
    apply: "build",
    applyToEnvironment: (environment) => environment.name === "client",
    async writeBundle({ dir }) {
      if (!dir) this.error("The client build has no output directory");
      const { count, warnings } = await generateSW(
        serviceWorkerOptions(dir, buildId)
      );
      // A skipped file would break the app without a connection.
      if (warnings.length > 0) this.error(warnings.join("\n"));
      this.info(`sw.js stores ${count} files`);
    },
  };
}
