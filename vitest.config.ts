import { defineConfig } from "vitest/config";

export default defineConfig({
  define: {
    __BUILD_ID__: JSON.stringify("test"),
    __SITE_URL__: JSON.stringify("https://workouts.test/"),
  },
  resolve: {
    alias: {
      "@": new URL("./src", import.meta.url).pathname,
    },
  },
  test: {
    globals: true,
    environment: "happy-dom",
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
    exclude: ["src/**/*.integration.test.{ts,tsx}", "node_modules"],
    passWithNoTests: true,
    // The first test of a file that starts ESLint or renders a page takes more than
    // the default 5 seconds on a busy machine.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
