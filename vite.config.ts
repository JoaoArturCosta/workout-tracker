import { fileURLToPath } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { defineConfig } from "vite";

import { ALERT_WORKER, serviceWorker } from "./build/service-worker-plugin.ts";

const buildId = crypto.randomUUID();
const revalidate = { "cache-control": "public, max-age=0, must-revalidate" };

export default defineConfig({
  define: { __BUILD_ID__: JSON.stringify(buildId) },
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  plugins: [
    tailwindcss(),
    tanstackStart(),
    nitro({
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
});
