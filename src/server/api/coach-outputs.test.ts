import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { OkOutput } from "@/server/coaching/outputs";
import { isCoaching, NOT_IN_WRITES, WRITES } from "@/server/coaching/testing/harness";
import { createInnerTRPCContext, createTRPCRouter, publicProcedure } from "@/server/api/trpc";
import { appRouter } from "./root";

/**
 * The parts of a schema that let a field through that nobody listed. A kind this
 * function does not know counts as one, so teach it only a closed kind.
 */
const openParts = (schema: z.ZodTypeAny | undefined, at: string): string[] => {
  if (!schema) return [`${at}: no schema`];
  if (schema instanceof z.ZodObject) {
    const { unknownKeys, catchall } = schema._def;
    const open = unknownKeys === "passthrough" || !(catchall instanceof z.ZodNever);
    return [
      ...(open ? [`${at}: passthrough`] : []),
      ...Object.entries(schema.shape as z.ZodRawShape).flatMap(([key, value]) =>
        openParts(value, `${at}.${key}`)
      ),
    ];
  }
  if (schema instanceof z.ZodArray) return openParts(schema.element, `${at}[]`);
  if (schema instanceof z.ZodNullable || schema instanceof z.ZodOptional) {
    return openParts(schema.unwrap(), at);
  }
  if (schema instanceof z.ZodUnion || schema instanceof z.ZodDiscriminatedUnion) {
    return [...schema.options].flatMap((option) => openParts(option, at));
  }
  const closed = [z.ZodString, z.ZodNumber, z.ZodBoolean, z.ZodDate, z.ZodEnum, z.ZodLiteral];
  return closed.some((kind) => schema instanceof kind)
    ? []
    : [`${at}: ${schema._def.typeName}`];
};

const procedures = appRouter._def.procedures as unknown as Record<
  string,
  { _def: { type: "query" | "mutation"; output?: z.ZodTypeAny } }
>;
const coaching = Object.keys(procedures).filter(isCoaching);
/** An athlete's own router, but a coach writes what it answers. */
const templates = Object.keys(procedures).filter((path) => path.startsWith("template."));

describe("what a coaching or template procedure answers", () => {
  it.each([...coaching, ...templates])("%s lists every field", (path) => {
    expect(openParts(procedures[path]._def.output, path)).toEqual([]);
  });

  it("counts every router as coaching that is not named as an athlete's", () => {
    expect(["coach.a.b", "coaching.a", "checkin.a"].map(isCoaching)).toEqual([true, true, true]);
    expect(["preferences.get", "session.start"].map(isCoaching)).toEqual([false, false]);
  });

  // Nobody looks for a derived value in the answer of a mutation. So each one is
  // either held to `OkOutput` below, or someone wrote down why it need not be.
  it("is decided for every mutation, once", () => {
    const mutations = coaching.filter((path) => procedures[path]._def.type === "mutation");
    const decided = [...Object.keys(WRITES), ...Object.keys(NOT_IN_WRITES)];
    expect(decided.sort()).toEqual(mutations.sort());
  });

  // The matrix makes every later write of these tables join `WRITES`. An answer with
  // more in it could tell a client how long their coach's note is.
  it.each(Object.keys(WRITES))("%s says only that it saved", (path) => {
    expect(procedures[path]._def.output).toBe(OkOutput);
  });
  it("has nothing else in that answer", () => {
    expect(Object.keys(WRITES).length).toBeGreaterThanOrEqual(3);
    expect(Object.keys(OkOutput.shape)).toEqual(["ok"]);
  });

  it("finds a schema that lets anything through", () => {
    const parts = (schema?: z.ZodTypeAny) => openParts(schema, "x");
    expect(parts()).toEqual(["x: no schema"]);
    expect(parts(z.any())).toEqual(["x: ZodAny"]);
    expect(parts(z.object({ a: z.array(z.unknown()) }))).toEqual(["x.a[]: ZodUnknown"]);
    expect(parts(z.object({ a: z.object({}).passthrough().nullable() }))).toEqual([
      "x.a: passthrough",
    ]);
    expect(parts(z.object({}).catchall(z.string()))).toEqual(["x: passthrough"]);
    expect(parts(z.record(z.string()))).toEqual(["x: ZodRecord"]);
    expect(parts(z.union([z.null(), z.custom<string>()]))).toEqual([
      "x: ZodNull",
      "x: ZodAny",
    ]);
    expect(parts(z.object({ a: z.string() }).transform((row) => row))).toEqual([
      "x: ZodEffects",
    ]);
    expect(parts(z.object({ a: z.date().nullable(), b: z.enum(["c"]) }))).toEqual([]);
  });

  it("does not leave the server with a field nobody listed", async () => {
    const row = { name: "Ana", image: "secret", inner: { ok: true, note: "secret" } };
    const schema = z.object({ name: z.string(), inner: z.object({ ok: z.boolean() }) });
    const router = createTRPCRouter({
      one: publicProcedure.output(schema).query(() => row),
      many: publicProcedure.output(z.array(schema)).mutation(() => [row]),
      wrong: publicProcedure.output(schema).query(() => ({ ...row, name: null as never })),
    });
    const context = createInnerTRPCContext({ session: null });
    const listed = { name: "Ana", inner: { ok: true } };
    const caller = router.createCaller(context);
    expect(await caller.one()).toEqual(listed);
    expect(await caller.many()).toEqual([listed]);

    const fetched = async (path: string, method: string) => {
      const response = await fetchRequestHandler({
        endpoint: "/api/trpc",
        router,
        req: new Request(`http://localhost/api/trpc/${path}`, {
          method,
          headers: { "content-type": "application/json" },
        }),
        createContext: () => context,
      });
      return { status: response.status, body: await response.text() };
    };
    for (const [path, method] of [["one", "GET"], ["many", "POST"]]) {
      const { status, body } = await fetched(path, method);
      expect(status).toBe(200);
      expect(body).toContain("Ana");
      expect(body).not.toContain("secret");
    }
    // A wrong answer is a plain 500, without the answer in it.
    const { status, body } = await fetched("wrong", "GET");
    expect(status).toBe(500);
    expect(body).not.toMatch(/secret|Ana|invalid_type/);
  });
});
