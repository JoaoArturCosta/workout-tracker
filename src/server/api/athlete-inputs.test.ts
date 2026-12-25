import { describe, expect, it } from "vitest";
import { z } from "zod";

import { clientIdInput } from "@/server/coaching/access";
import { appRouter } from "./root";

/** Every key of an input, at any depth, with the schema it has. */
const keysOf = (schema: z.ZodTypeAny): [string, z.ZodTypeAny][] => {
  if (schema instanceof z.ZodObject) {
    const shape = schema.shape as z.ZodRawShape;
    return Object.entries(shape).flatMap(([key, value]) => [
      [key, value] as [string, z.ZodTypeAny],
      ...(value === clientIdInput ? [] : keysOf(value)),
    ]);
  }
  if (schema instanceof z.ZodEffects) return keysOf(schema.innerType());
  if (
    schema instanceof z.ZodOptional ||
    schema instanceof z.ZodNullable ||
    schema instanceof z.ZodReadonly
  ) {
    return keysOf(schema.unwrap());
  }
  if (schema instanceof z.ZodDefault || schema instanceof z.ZodCatch) {
    return keysOf(schema._def.innerType);
  }
  if (schema instanceof z.ZodArray) return keysOf(schema.element);
  if (schema instanceof z.ZodUnion || schema instanceof z.ZodDiscriminatedUnion) {
    return [...schema.options].flatMap(keysOf);
  }
  if (schema instanceof z.ZodIntersection) {
    return [...keysOf(schema._def.left), ...keysOf(schema._def.right)];
  }
  const leaves = [z.ZodString, z.ZodNumber, z.ZodBoolean, z.ZodEnum, z.ZodLiteral];
  if ([...leaves, z.ZodNull, z.ZodUndefined, z.ZodVoid].some((leaf) => schema instanceof leaf)) {
    return [];
  }
  // A record or z.any() can carry any key, so the tests below could not see it.
  throw new Error(`Teach this test about ${schema._def.typeName}`);
};

const procedures = appRouter._def.procedures as unknown as Record<
  string,
  { _def: { inputs: z.ZodTypeAny[] } }
>;
const inputs = Object.entries(procedures).flatMap(([path, { _def }]) =>
  _def.inputs.flatMap(keysOf).map(([key, schema]) => ({ path, key, schema }))
);
const byCoach = inputs.filter(({ path }) => path.startsWith("coach."));
const byAthlete = inputs.filter(({ path }) => !path.startsWith("coach."));

describe("inputs that name a person", () => {
  it("finds the inputs", () => {
    expect(byAthlete.map(({ path, key }) => `${path} ${key}`)).toEqual(
      expect.arrayContaining([
        "session.command sessionSetId",
        "template.create exerciseId",
        "template.getAll includeArchived",
      ])
    );
    expect(byCoach.map(({ path, key }) => `${path} ${key}`)).toContain(
      "coach.clients.get clientId"
    );
  });

  it("exist only under coach", () => {
    const names = ["clientId", "coachId", "athleteId", "userId"];
    expect(byAthlete.filter(({ key }) => names.includes(key))).toEqual([]);
    // It must equal the session's own user, or the call is refused.
    expect(
      byAthlete.filter(({ key }) => key === "accountId").map(({ path }) => path)
    ).toEqual(["session.command"]);
  });

  it("are called clientId and stay sealed under coach", () => {
    const names = ["coachId", "athleteId", "userId", "accountId", "client"];
    expect(byCoach.filter(({ key }) => names.includes(key))).toEqual([]);
    expect(
      byCoach.filter(({ key, schema }) => key === "clientId" && schema !== clientIdInput)
    ).toEqual([]);
  });
});
