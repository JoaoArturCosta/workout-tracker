import js from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import tseslint from "typescript-eslint";

// Text belongs in src/messages, in both languages. These find a text with a
// letter that stands in the code instead, also as one side of `? :`, `??`, `&&`
// and `+`. A later config block that sets `no-restricted-syntax` for the same
// files replaces them, so such a block must repeat them.
const LETTER = "/[A-Za-zÀ-ÿ]/";
const CHOICE = ":matches(ConditionalExpression, LogicalExpression, BinaryExpression[operator='+'])";
const textIn = (parent) =>
  [0, 1, 2, 3].flatMap((depth) => {
    const path = `${parent} > ${`${CHOICE} > `.repeat(depth)}`;
    return [`${path}Literal[value=${LETTER}]`, `${path}TemplateLiteral > TemplateElement[value.raw=${LETTER}]`];
  });
const READ_ATTRIBUTE = "JSXAttribute[name.name=/^(aria-label|placeholder|title|alt|label|description)$/]";
const TOAST = "CallExpression[callee.object.name='toast']";
const TEXT_OUTSIDE_MESSAGES = [
  `JSXText[value=${LETTER}]`,
  ...textIn(":matches(JSXElement, JSXFragment) > JSXExpressionContainer"),
  `${READ_ATTRIBUTE} > Literal[value=${LETTER}]`,
  ...textIn(`${READ_ATTRIBUTE} > JSXExpressionContainer`),
  ...textIn(TOAST),
  ...textIn(`${TOAST} > ObjectExpression > Property[key.name=/^(title|description|label)$/]`),
  `${TOAST} MemberExpression[property.name='message']`,
  ...textIn("CallExpression[callee.name='confirm'] > ObjectExpression > Property[key.name=/^(title|description|confirmLabel)$/]"),
].map((selector) => ({
  selector,
  message: "Put this text in src/messages, in both languages.",
}));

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
    files: ["src/**/*.tsx", "src/hooks/**/*.ts"],
    ignores: [
      "**/*.test.*",
      "src/test/**",
      // Phase 2 replaces the template editor.
      "src/components/templates/**",
      // Progress is translated after the pilot.
      "src/pages/progress.tsx",
      "src/components/progress/**",
    ],
    rules: { "no-restricted-syntax": ["error", ...TEXT_OUTSIDE_MESSAGES] },
  }
);
