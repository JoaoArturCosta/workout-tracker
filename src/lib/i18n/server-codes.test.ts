import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { TRPC_ERROR_CODES_BY_KEY } from "@trpc/server/rpc";
import { describe, expect, it } from "vitest";

import { SERVER_CODES, type FailureOverrides } from "./failure-key";

const SERVER = "src/server";
const files = readdirSync(SERVER, { recursive: true, encoding: "utf8" })
  .filter((name) => name.endsWith(".ts") && !/\.test\.ts$/.test(name));

/** "TEMPLATE_NOT_FOUND" as text, and TEMPLATE_NOT_FOUND as an object key. */
const CODE = /"([A-Z]+(?:_[A-Z]+)+)"|^[\s*]*([A-Z]+(?:_[A-Z]+)+):/gm;

describe("the codes of the server", () => {
  const environment = readFileSync("src/env.mjs", "utf8");
  const codes = new Set(
    files
      .flatMap((name) => [...readFileSync(join(SERVER, name), "utf8").matchAll(CODE)])
      .map(([, text, key]) => (text ?? key)!)
      .filter((code) => !(code in TRPC_ERROR_CODES_BY_KEY) && !environment.includes(code))
  );

  it("finds them", () => {
    expect([...codes]).toEqual(expect.arrayContaining(["TEMPLATE_NOT_FOUND", "WORKOUT_ENDED"]));
  });

  // The types cover the codes that have a union. This covers the others.
  it("all have a sentence", () => {
    expect([...codes].filter((code) => !Object.hasOwn(SERVER_CODES, code))).toEqual([]);
  });
});

it("refuses a misspelt code and a missing sentence", () => {
  const overrides: FailureOverrides[] = [
    { STALE_CONTROLLER: "controlMoved", NOT_FOUND: "noWorkoutHere" },
    // @ts-expect-error No such code.
    { STALE_CONTROLER: "controlMoved" },
    // @ts-expect-error No such sentence.
    { STALE_CONTROLLER: "controlMovd" },
  ];
  expect(overrides).toHaveLength(3);
});
