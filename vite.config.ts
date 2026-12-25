import { fileURLToPath } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { defineConfig } from "vite";

import { ALERT_WORKER, serviceWorker } from "./build/service-worker-plugin.ts";

const buildId = crypto.randomUUID();
const revalidate = { "cache-control": "public, max-age=0, must-revalidate" };

export default defineConfig(async ({ command }) => {
  // A build with a missing setting must fail, not go live and answer 500.
  if (command === "build") await import("./src/env.mjs");
  const siteUrl = new URL(process.env.NEXTAUTH_URL || "http://localhost:3000");

  return {
    define: {
      __BUILD_ID__: JSON.stringify(buildId),
      __SITE_URL__: JSON.stringify(siteUrl.href),
    },
    resolve: {
      alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
    },
    plugins: [
      tailwindcss(),
      tanstackStart({
        // Fail the build if server code would reach the browser.
        importProtection: {
          behavior: { build: "error" },
          client: {
            files: [
              "**/*.server.*",
              "src/server/**",
              "src/lib/db/**",
              "src/env.mjs",
            ],
            specifiers: ["effect", /^effect\//, /^@effect\//],
          },
        },
      }),
      nitro({
        // Vercel compresses by itself.
        compressPublicAssets: !process.env.VERCEL,
        routeRules: {
          "/**": {
            headers: {
              "X-Frame-Options": "DENY",
              "X-Content-Type-Options": "nosniff",
              "Referrer-Policy": "strict-origin-when-cross-origin",
            },
          },
          "/sw.js": { headers: revalidate },
          [`/${ALERT_WORKER}`]: { headers: revalidate },
        },
      }),
      viteReact(),
      serviceWorker(buildId),
    ],
  };
});
