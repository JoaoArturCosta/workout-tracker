// @vitest-environment node
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const eslint = new ESLint();
/** The rules that refuse this code in this file. The file need not exist. */
const refusals = async (filePath: string, code: string) => {
  const [{ messages }] = await eslint.lintText(code, { filePath });
  const rules = messages
    .map(({ ruleId }) => ruleId)
    .filter((ruleId) => !ruleId || ruleId.includes("restricted"));
  return [...new Set(rules)];
};

const CAST = "no-restricted-syntax";
const IMPORT = "@typescript-eslint/no-restricted-imports";
const router = "src/server/api/routers/example.ts";
const coaching = "src/server/coaching/example.ts";
const templates = "src/server/templates/example.ts";
const coachRouters = [
  "src/server/api/routers/coach.ts",
  "src/server/api/routers/coaching.ts",
  "src/server/api/routers/coach-programme.ts",
  "src/server/api/routers/coach/programme.ts",
  "src/server/api/routers/checkin.ts",
];

describe("the access types", () => {
  const types = 'import type { Coach, LeavingUser, LockedAthlete, LockedMembership, LockedSubject, Membership, Received, SignedInUserId, Subject, UncheckedClientId } from "@/server/coaching/access";\n';

  it.each([
    "{} as Subject",
    "{} as unknown as LockedSubject",
    "<Subject>{}",
    '"id" as unknown as Coach',
    "{} as UncheckedClientId",
    "{} as SignedInUserId",
    "{} as Membership",
    "{} as Received",
    "{} as unknown as LockedMembership",
    '{ userId: "id" } as unknown as LeavingUser',
    "{ athleteId: 1, membership: null } as unknown as LockedAthlete",
    "[] as Subject[]",
    "{} as { subject: Subject }",
    '{} as import("@/server/coaching/access").Subject',
  ])("cannot be forged with a cast: %s", async (expression) => {
    for (const file of [router, coaching, "src/server/example.test.ts"]) {
      expect(await refusals(file, `${types}export const forged = ${expression};`)).toEqual([
        CAST,
      ]);
    }
  });

  it("can be used in an annotation, also inside another cast", async () => {
    const code = `${types}export const read = ((subject: Subject) => subject.athleteId) as unknown;`;
    expect(await refusals(coaching, code)).toEqual([]);
  });
});

describe("the signed-in user id", () => {
  const from = 'from "@/server/coaching/access";';
  const make = 'signedInUserId({ user: { id: "a" }, expires: "" })';

  it.each([
    `import { signedInUserId } ${from}\nexport const a = ${make};`,
    `import { signedInUserId as sign } ${from}\nexport const a = sign;`,
    `import * as access ${from}\nexport const a = access.${make};`,
    `export { signedInUserId } ${from}`,
  ])("is made from the session in one place: %s", async (code) => {
    for (const file of [router, coaching, templates, ...coachRouters, "src/server/example.test.ts"]) {
      expect(await refusals(file, code)).toEqual([CAST]);
    }
  });
});

describe("the database client", () => {
  it.each([
    'import { db } from "@/lib/db";\nexport const a = db;',
    'import { db, type Database } from "@/lib/db";\nexport const a: Database = db;',
    'import * as all from "@/lib/db";\nexport const a = all;',
    'import { db } from "../../lib/db";\nexport const a = db;',
    'export { db } from "@/lib/db";',
  ])("is not imported by the modules that take it as a parameter: %s", async (code) => {
    for (const file of [coaching, templates, ...coachRouters]) {
      expect(await refusals(file, code)).toEqual([IMPORT]);
    }
  });

  it("may be named as a type", async () => {
    const code = 'import type { Database } from "@/lib/db";\nexport type A = Database;';
    expect(await refusals(coaching, code)).toEqual([]);
    expect(await refusals(templates, code)).toEqual([]);
  });
});

describe("the coaching tables", () => {
  const tables = [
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
  const imports = [
    ...tables.map(
      (table) => `import { ${table} } from "@/lib/db/schema";\nexport const a = ${table};`
    ),
    'import { coachProfiles as p } from "@/lib/db/schema";\nexport const a = p;',
    'import { coachProfiles } from "@/lib/db";\nexport const a = coachProfiles;',
    'import * as schema from "@/lib/db/schema";\nexport const a = schema.users;',
  ];
  const members = tables.map(
    (table) =>
      `import type { Database } from "@/lib/db";\nexport const a = (db: Database) => db.query.${table}.findMany();`
  );

  it.each(imports)("are not imported outside the coaching module: %s", async (code) => {
    expect(await refusals(router, code)).toEqual([IMPORT]);
    expect(await refusals(templates, code)).toEqual([IMPORT]);
    for (const file of coachRouters) expect(await refusals(file, code)).toEqual([IMPORT]);
    expect(await refusals("src/pages/example.tsx", code)).toEqual([IMPORT]);
  });

  it.each(members)("are not reached through the client either: %s", async (member) => {
    expect(await refusals(router, member)).toEqual([CAST]);
    expect(await refusals(templates, member)).toEqual([CAST]);
  });

  it("are open to the coaching module, scripts and tests", async () => {
    for (const file of [
      coaching,
      "scripts/example.ts",
      "src/server/example.test.ts",
      "src/server/example.integration.test.ts",
    ]) {
      expect(await refusals(file, imports[0])).toEqual([]);
    }
  });

  it("leaves the other tables alone", async () => {
    const code = 'import { users } from "@/lib/db/schema";\nexport const a = users;';
    expect(await refusals(router, code)).toEqual([]);
    expect(await refusals(templates, code)).toEqual([]);
  });
});
