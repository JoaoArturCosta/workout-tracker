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

// The access rules of coaching. A later block replaces an earlier one that sets the
// same rule on a file, so each block lists everything that holds for its files.
// src/test/lint-rules.test.ts tries them all.
const ACCESS_TYPES =
  "/^(Coach|Subject|LockedSubject|Membership|LockedMembership|LockedAthlete|LeavingUser|Received|SignedInUserId|UncheckedClientId)$/";
const noAccessCast = [
  `TSTypeReference[typeName.name=${ACCESS_TYPES}]`,
  `TSTypeReference[typeName.right.name=${ACCESS_TYPES}]`,
  `TSImportType[qualifier.name=${ACCESS_TYPES}]`,
].flatMap((type) =>
  ["TSAsExpression", "TSTypeAssertion"].map((cast) => ({
    // The cast's own type, or a part of it. Not a type inside the expression.
    selector: `${cast} > ${type}.typeAnnotation, ${cast} > .typeAnnotation ${type}`,
    message:
      "Only src/server/coaching/access.ts makes these, after it checked the relationship.",
  }))
);
const noOwnSignIn = {
  selector: [
    "ImportSpecifier[imported.name='signedInUserId']",
    "ExportSpecifier[local.name='signedInUserId']",
    "MemberExpression[property.name='signedInUserId']",
  ].join(", "),
  message: "Use `ctx.self`. Only `protectedProcedure` says who is signed in.",
};
const noForgedAccess = [...noAccessCast, noOwnSignIn];
const COACHING_TABLES = [
  "coachProfiles",
  "coachingRelationships",
  "coachingConsents",
  "clientProfiles",
  "coachNotes",
  "dailyTargets",
  "dailyCheckins",
  "weeklyCheckins",
  "weeklyReviews",
];
const noCoachingTableMember = {
  selector: `MemberExpression[property.name=/^(${COACHING_TABLES.join("|")})$/]`,
  message: "Only src/server/coaching/ reads the coaching tables.",
};
const noCoachingTables = {
  regex: "(^|/)db(/index|/schema)?$",
  importNames: COACHING_TABLES,
  message: "Only src/server/coaching/ reads the coaching tables.",
};
const noDatabaseClient = {
  regex: "(^|/)lib/db(/index)?$",
  allowTypeImports: true,
  message: "Use the database of the caller, so its transaction is used.",
};
const TESTS = ["src/**/*.test.{ts,tsx}", "src/test/**"];
// These two hand the whole schema to Drizzle.
const DATABASE_SETUP = ["src/lib/db/**", "src/server/effect/db.ts"];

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
    files: ["**/*.{ts,tsx}"],
    rules: { "no-restricted-syntax": ["error", ...noForgedAccess] },
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/server/coaching/**", ...DATABASE_SETUP, ...TESTS],
    rules: {
      "no-restricted-syntax": ["error", ...noForgedAccess, noCoachingTableMember],
      "@typescript-eslint/no-restricted-imports": [
        "error",
        { patterns: [noCoachingTables] },
      ],
    },
  },
  {
    files: ["src/server/coaching/**/*.ts", "src/server/templates/**/*.ts"],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        { patterns: [noDatabaseClient] },
      ],
    },
  },
  {
    files: [
      "src/server/templates/**/*.ts",
      "src/server/api/routers/coach*.ts",
      "src/server/api/routers/coach*/**/*.ts",
      "src/server/api/routers/checkin.ts",
    ],
    ignores: TESTS,
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        { patterns: [noDatabaseClient, noCoachingTables] },
      ],
    },
  },
  {
    // Last, because it covers a part of the files above and repeats their rules.
    files: ["src/**/*.tsx", "src/{hooks,components,pages}/**/*.ts"],
    ignores: [
      "**/*.test.*",
      "src/test/**",
      // Progress is translated after the pilot.
      "src/pages/progress.tsx",
      "src/components/progress/**",
    ],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...noForgedAccess,
        noCoachingTableMember,
        ...TEXT_OUTSIDE_MESSAGES,
      ],
    },
  }
);
