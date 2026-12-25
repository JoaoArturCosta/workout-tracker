import js from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import tseslint from "typescript-eslint";

// Text belongs in src/messages, in both languages. These find a text with a
// letter that stands in the code instead, also as one side of `? :`, `??`, `&&`
// and `+`, and an error's own words. A later config block that sets
// `no-restricted-syntax` for the same files replaces them, so such a block must
// repeat them. docs/adr/0011 says what they cannot see.
const LETTER = "/[A-Za-zÀ-ÿ]/";
const CHOICE = ":matches(ConditionalExpression, LogicalExpression, BinaryExpression[operator='+'], TSAsExpression)";
const paths = (parent) => [0, 1, 2, 3, 4, 5].map((depth) => `${parent} > ${`${CHOICE} > `.repeat(depth)}`);
const textIn = (parent, text = LETTER) =>
  paths(parent).flatMap((path) => [
    `${path}Literal[value=${text}]`,
    `${path}TemplateLiteral > TemplateElement[value.raw=${text}]`,
  ]);
const errorIn = (parent) =>
  paths(parent).flatMap((path) =>
    ["", "ChainExpression > ", "TemplateLiteral > "].map(
      (wrapper) => `${path}${wrapper}MemberExpression[property.name='message']`
    )
  );

const STYLE = "JSXElement[openingElement.name.name='style']";
const CONTENT = `:matches(JSXElement:not(${STYLE}), JSXFragment)`;
const READ_ATTRIBUTE = `JSXAttribute[name.name=/^(${[
  "aria-label", "aria-description", "aria-valuetext", "aria-roledescription",
  "placeholder", "title", "alt", "label", "description", "children",
  "heading", "subtitle", "tooltip", "hint", "helperText", "message", "error",
  "emptyText", "confirmLabel", "cancelLabel", "submitLabel",
].join("|")})$/]`;
const TOAST = "CallExpression[callee.object.name='toast']";
const TOAST_TEXT = `${TOAST} > ObjectExpression > Property[key.name=/^(title|description|label|loading|success|error)$/]`;
// Any function, because each screen may wrap `confirm` in its own.
const QUESTION = "CallExpression:not([callee.object.name='toast']) > ObjectExpression > Property[key.name=/^(title|description|confirmLabel|cancelLabel)$/]";
// `const { message } = error`, also where a caught error or a refusal is given.
const AN_ERROR = "/^(e|err|cause|reason)$|error$/i";
const TAKEN_APART = `:matches(${[
  `VariableDeclarator[init.name=${AN_ERROR}]`,
  `VariableDeclarator[init.property.name=${AN_ERROR}]`,
  "CatchClause",
  "CallExpression[callee.property.name='catch'] > ArrowFunctionExpression",
  "Property[key.name='onError'] > ArrowFunctionExpression",
].join(", ")}) > ObjectPattern`;
const TEXT_OUTSIDE_MESSAGES = [
  `${CONTENT} > JSXText[value=${LETTER}]`,
  ...textIn(`${CONTENT} > JSXExpressionContainer`),
  ...errorIn("JSXElement > JSXExpressionContainer"),
  `${READ_ATTRIBUTE} > Literal[value=${LETTER}]`,
  ...textIn(`${READ_ATTRIBUTE} > JSXExpressionContainer`),
  ...errorIn(`${READ_ATTRIBUTE} > JSXExpressionContainer`),
  ...textIn(TOAST),
  ...textIn(TOAST_TEXT),
  ...textIn(`${TOAST_TEXT} > ArrowFunctionExpression`),
  ...textIn(`${TOAST} > ObjectExpression > Property[key.name=/^(action|cancel)$/] > ObjectExpression > Property[key.name='label']`),
  `${TOAST} MemberExpression[property.name='message']`,
  `${TAKEN_APART} > Property[key.name='message']`,
  ...textIn(QUESTION),
  // State may hold the key of a message, which has no space and no capital.
  ...textIn("CallExpression[callee.name=/^set\\w*(Error|Message)$/]", "/\\s|^[A-ZÀ-Ý]/"),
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
              message: "Use Effect only in src/server/. See docs/adr/0012.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["src/**/*.tsx", "src/{hooks,components,pages}/**/*.ts"],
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
