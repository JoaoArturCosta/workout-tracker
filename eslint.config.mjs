import js from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      ".output/**",
      ".next/**",
      ".nitro/**",
      ".tanstack/**",
      ".vercel/**",
      ".verify/**",
      "public/worker-*.js",
      "src/routeTree.gen.ts",
    ],
  },
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    plugins: { "react-hooks": reactHooks },
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
      // An empty catch marks storage that may be blocked.
      "no-empty": ["error", { allowEmptyCatch: true }],
    },
  },
  {
    // The browser must not download Effect. vite.config.ts checks it too.
    files: ["**/*.{ts,tsx,js,mjs}"],
    ignores: ["src/server/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["effect", "effect/*", "@effect/*"],
              message: "Use Effect only in src/server/. See docs/adr/0011.",
            },
          ],
        },
      ],
    },
  }
);
