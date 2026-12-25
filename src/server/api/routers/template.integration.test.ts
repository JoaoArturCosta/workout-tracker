import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { asc, eq, inArray } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { exercises, templateExercises, users, workoutTemplates } from "@/lib/db/schema";
import { logServerError } from "@/server/api/log-error";
import { appRouter } from "@/server/api/root";
import { createTestDatabase } from "@/test/db";
import { removeUsers } from "@/test/remove-users";
import { createTestContext, createUnauthenticatedTestContext } from "@/test/server-context";

const id = (n: number) => `a0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const athlete = id(1);
const stranger = id(2);
const newcomer = id(3);
// Not in the order the templates list them.
const bench = id(12);
const plank = id(11);
const push = id(21);
const empty = id(22);
const archived = id(23);
const foreign = id(24);
const unknown = id(99);

const created = "2026-01-02T03:04:05.000Z";
const archivedOn = "2026-02-03T04:05:06.000Z";
const anId = expect.stringMatching(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
const aTime = expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);

/** Whole answers, so a field that appears or disappears fails a test. */
const benchExercise = {
  id: bench,
  name: "Bench Press",
  muscleGroup: "chest",
  equipment: "barbell",
  isCustom: true,
  createdAt: created,
};
const plankExercise = {
  ...benchExercise,
  id: plank,
  name: "Plank",
  muscleGroup: "core",
  equipment: null,
};
const pushBench = {
  id: id(31),
  templateId: push,
  exerciseId: bench,
  orderIndex: 0,
  sets: 3,
  mode: "Reps",
  repsMin: 8,
  repsMax: 10,
  targetSeconds: null,
  rpeTarget: 8,
  restTimeSeconds: 90,
  exercise: benchExercise,
};
const pushPlank = {
  id: id(32),
  templateId: push,
  exerciseId: plank,
  orderIndex: 1,
  sets: 2,
  mode: "Duration",
  repsMin: null,
  repsMax: null,
  targetSeconds: 45,
  rpeTarget: null,
  restTimeSeconds: 0,
  exercise: plankExercise,
};
const archivedBench = { ...pushBench, id: id(33), templateId: archived };
const template = (fields: object) => ({
  userId: athlete,
  archivedAt: null,
  createdAt: created,
  updatedAt: created,
  coached: false,
  ...fields,
});
const pushRow = template({ id: push, name: "Push", dayNumber: 2 });
const emptyRow = template({ id: empty, name: "Empty", dayNumber: 1 });
const archivedRow = template({
  id: archived,
  name: "Old",
  dayNumber: 3,
  archivedAt: archivedOn,
});
const pushTemplate = { ...pushRow, template_exercises: [pushBench, pushPlank] };
const emptyTemplate = { ...emptyRow, template_exercises: [] };
const archivedTemplate = { ...archivedRow, template_exercises: [archivedBench] };

const ok = (data: unknown) => ({ status: 200, body: { result: { data } } });
const refusal = (
  path: string,
  answer: {
    code: string;
    httpStatus: number;
    rpc: number;
    message: string;
    zodError?: object;
    domainErrorCode?: string | null;
  }
) => ({
  status: answer.httpStatus,
  body: {
    error: {
      message: answer.message,
      code: answer.rpc,
      data: {
        code: answer.code,
        httpStatus: answer.httpStatus,
        path: `template.${path}`,
        zodError: answer.zodError ?? null,
        domainErrorCode: answer.domainErrorCode ?? null,
      },
    },
  },
});
const signedOut = (path: string) =>
  refusal(path, {
    code: "UNAUTHORIZED",
    httpStatus: 401,
    rpc: -32001,
    message: "UNAUTHORIZED",
  });
const notFound = (path: string) =>
  refusal(path, {
    code: "NOT_FOUND",
    httpStatus: 404,
    rpc: -32004,
    message: "NOT_FOUND",
    domainErrorCode: "TEMPLATE_NOT_FOUND",
  });
const unexpected = (path: string) =>
  refusal(path, {
    code: "INTERNAL_SERVER_ERROR",
    httpStatus: 500,
    rpc: -32603,
    message: "Something went wrong. Please try again.",
  });

const queries = ["getAll", "getByDay", "getById"];
const benchInput = { exerciseId: bench, orderIndex: 0, sets: 3, repsMin: 8, repsMax: 10 };
const plankInput = {
  exerciseId: plank,
  orderIndex: 1,
  sets: 2,
  mode: "Duration",
  targetSeconds: 45,
};

describe.skipIf(!process.env.TEST_DATABASE_URL)("template router", () => {
  // The router waits at most 200 ms for a lock, so a test can make it fail.
  const { db } = process.env.TEST_DATABASE_URL
    ? createTestDatabase({ options: "-c lock_timeout=200" })
    : ({} as ReturnType<typeof createTestDatabase>);
  const outside = process.env.TEST_DATABASE_URL
    ? createTestDatabase()
    : ({} as ReturnType<typeof createTestDatabase>);
  const everyone = [athlete, stranger, newcomer];

  const clean = () => removeUsers(outside.db, everyone);
  beforeEach(async () => {
    await clean();
    await outside.db
      .insert(users)
      .values(everyone.map((user) => ({ id: user, email: `${user}@templates.test` })));
    const createdAt = new Date(created);
    const row = ({ id, name, dayNumber }: { id: string; name: string; dayNumber: number }) => ({
      id,
      name,
      dayNumber,
      userId: athlete,
      createdAt,
      updatedAt: createdAt,
    });
    await outside.db.insert(exercises).values([
      { ...plankExercise, muscleGroup: "core", userId: athlete, createdAt },
      { ...benchExercise, muscleGroup: "chest", userId: athlete, createdAt },
    ]);
    // Not in the order of their days.
    await outside.db.insert(workoutTemplates).values([
      { ...row({ id: archived, name: "Old", dayNumber: 3 }), archivedAt: new Date(archivedOn) },
      row({ id: push, name: "Push", dayNumber: 2 }),
      { ...row({ id: foreign, name: "Foreign", dayNumber: 4 }), userId: stranger },
      row({ id: empty, name: "Empty", dayNumber: 1 }),
    ]);
    // Not in the order of their positions.
    await outside.db.insert(templateExercises).values([
      { ...pushPlank, mode: "Duration" },
      { ...archivedBench, mode: "Reps" },
      { ...pushBench, mode: "Reps" },
      { ...pushBench, id: id(34), templateId: foreign, mode: "Reps" },
    ]);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await clean();
    await Promise.all([db.$client.end(), outside.pool.end()]);
  });

  /** Through the HTTP handler: a direct caller skips the error formatter. */
  const call = async (path: string, input?: unknown, user: string | null = athlete) => {
    const isQuery = queries.includes(path);
    const url = new URL(`http://localhost/api/trpc/template.${path}`);
    if (isQuery && input !== undefined) url.searchParams.set("input", JSON.stringify(input));
    const response = await fetchRequestHandler({
      endpoint: "/api/trpc",
      router: appRouter,
      req: new Request(
        url,
        isQuery
          ? undefined
          : {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(input),
            }
      ),
      createContext: () =>
        user ? createTestContext({ db, userId: user }) : createUnauthenticatedTestContext(db),
      onError: logServerError,
    });
    return { status: response.status, body: await response.json() };
  };
  /** Every stored template and exercise row of the test's users. */
  const stored = async () => ({
    templates: await outside.db
      .select()
      .from(workoutTemplates)
      .where(inArray(workoutTemplates.userId, everyone))
      .orderBy(asc(workoutTemplates.id)),
    rows: await outside.db
      .select({ row: templateExercises })
      .from(templateExercises)
      .innerJoin(workoutTemplates, eq(templateExercises.templateId, workoutTemplates.id))
      .where(inArray(workoutTemplates.userId, everyone))
      .orderBy(asc(templateExercises.id)),
  });

  describe("reads", () => {
    it("lists the athlete's own templates by day, without archived ones", async () => {
      const active = ok([emptyTemplate, pushTemplate]);
      expect(await call("getAll")).toEqual(active);
      expect(await call("getAll", {})).toEqual(active);
      expect(await call("getAll", { includeArchived: false })).toEqual(active);
    });

    it("lists archived templates on request", async () => {
      expect(await call("getAll", { includeArchived: true })).toEqual(
        ok([emptyTemplate, pushTemplate, archivedTemplate])
      );
    });

    it("lists nothing for an athlete without templates", async () => {
      expect(await call("getAll", undefined, newcomer)).toEqual(ok([]));
    });

    it("finds the template of a day", async () => {
      expect(await call("getByDay", { dayNumber: 2 })).toEqual(ok(pushTemplate));
      expect(await call("getByDay", { dayNumber: 1 })).toEqual(ok(emptyTemplate));
    });

    it.each([
      ["no template", 7],
      ["only an archived template", 3],
      ["only another athlete's template", 4],
    ])("answers null for a day with %s", async (_, dayNumber) => {
      expect(await call("getByDay", { dayNumber })).toEqual(ok(null));
    });

    it("reads one template, also an archived one", async () => {
      expect(await call("getById", { id: push })).toEqual(ok(pushTemplate));
      expect(await call("getById", { id: empty })).toEqual(ok(emptyTemplate));
      expect(await call("getById", { id: archived })).toEqual(ok(archivedTemplate));
    });
  });

  describe("create", () => {
    it("stores the template and its exercises with their defaults", async () => {
      const answer = await call("create", {
        name: "  Legs ",
        dayNumber: 5,
        exercises: [plankInput, { ...benchInput, rpeTarget: 7, restTimeSeconds: 30 }],
      });
      const row = { ...template({ name: "Legs", dayNumber: 5 }), createdAt: aTime, updatedAt: aTime };
      expect(answer).toEqual(ok({ ...row, id: anId }));
      const { id: templateId } = answer.body.result.data;
      expect(await call("getById", { id: templateId })).toEqual(
        ok({
          ...answer.body.result.data,
          template_exercises: [
            { ...pushBench, id: anId, templateId, rpeTarget: 7, restTimeSeconds: 30 },
            { ...pushPlank, id: anId, templateId, restTimeSeconds: 120 },
          ],
        })
      );
    });

    it.each([["no"], ["an empty list of"]])("stores a template with %s exercises", async (kind) => {
      const answer = await call("create", {
        name: "Bare",
        dayNumber: 6,
        ...(kind !== "no" && { exercises: [] }),
      });
      expect(answer).toEqual(
        ok({
          ...template({ id: anId, name: "Bare", dayNumber: 6 }),
          createdAt: aTime,
          updatedAt: aTime,
        })
      );
      expect(await call("getByDay", { dayNumber: 6 })).toEqual(
        ok({ ...answer.body.result.data, template_exercises: [] })
      );
    });
  });

  describe("update", () => {
    it("replaces the exercises", async () => {
      const before = await stored();
      const answer = await call("update", {
        id: push,
        data: { name: "Push 2", dayNumber: 4, exercises: [{ ...plankInput, orderIndex: 0 }] },
      });
      expect(answer).toEqual(ok({ ...pushRow, name: "Push 2", dayNumber: 4, updatedAt: aTime }));
      expect(answer.body.result.data.updatedAt > created).toBe(true);
      const saved = await call("getById", { id: push });
      expect(saved).toEqual(
        ok({
          ...answer.body.result.data,
          template_exercises: [{ ...pushPlank, id: anId, orderIndex: 0, restTimeSeconds: 120 }],
        })
      );
      expect(saved.body.result.data.template_exercises[0].id).not.toBe(pushPlank.id);
      // Exercise rows name no athlete, so a delete too wide would reach everyone's.
      const after = await stored();
      const others = ({ rows }: typeof before) => rows.filter(({ row }) => row.templateId !== push);
      expect(others(before).map(({ row }) => row.templateId)).toEqual([archived, foreign]);
      expect(others(after)).toEqual(others(before));
    });

    it("removes every exercise for an empty list", async () => {
      const answer = await call("update", { id: push, data: { exercises: [] } });
      expect(answer).toEqual(ok({ ...pushRow, updatedAt: aTime }));
      expect(await call("getById", { id: push })).toEqual(
        ok({ ...answer.body.result.data, template_exercises: [] })
      );
    });

    it("keeps the day and the exercises when only the name is sent", async () => {
      const answer = await call("update", { id: push, data: { name: "Renamed" } });
      expect(answer).toEqual(ok({ ...pushRow, name: "Renamed", updatedAt: aTime }));
      expect(await call("getById", { id: push })).toEqual(
        ok({ ...answer.body.result.data, template_exercises: [pushBench, pushPlank] })
      );
    });

    it("saves an archived template, which stays archived", async () => {
      const answer = await call("update", { id: archived, data: { name: "Older" } });
      expect(answer).toEqual(ok({ ...archivedRow, name: "Older", updatedAt: aTime }));
      expect(await call("getById", { id: archived })).toEqual(
        ok({ ...answer.body.result.data, template_exercises: [archivedBench] })
      );
    });
  });

  it("numbers the positions itself, in the order that was sent", async () => {
    const at = (...positions: [number, number]) => [
      { ...plankInput, orderIndex: positions[0] },
      { ...benchInput, orderIndex: positions[1] },
    ];
    const order = async (id: string) =>
      (await call("getById", { id })).body.result.data.template_exercises.map(
        (row: { exerciseId: string; orderIndex: number }) => [row.exerciseId, row.orderIndex]
      );
    const created = await call("create", { name: "New", dayNumber: 5, exercises: at(0.5, 0) });
    expect(await order(created.body.result.data.id)).toEqual([
      [bench, 0],
      [plank, 1],
    ]);
    for (const positions of [at(4, 9), at(3, 3), at(0, 0.5)]) {
      expect(await call("update", { id: push, data: { exercises: positions } })).toMatchObject({
        status: 200,
      });
      expect(await order(push)).toEqual([
        [plank, 0],
        [bench, 1],
      ]);
    }
  });

  it("archives a template once", async () => {
    const answer = await call("archive", { id: push });
    expect(answer).toEqual(ok({ ...pushRow, archivedAt: aTime, updatedAt: aTime }));
    const { archivedAt, updatedAt } = answer.body.result.data;
    expect(updatedAt > created).toBe(true);
    expect(archivedAt).toBe(updatedAt);
    const before = await stored();
    expect(await call("archive", { id: push })).toEqual(notFound("archive"));
    expect(await stored()).toEqual(before);
    expect(await call("getById", { id: push })).toEqual(
      ok({ ...answer.body.result.data, template_exercises: [pushBench, pushPlank] })
    );
  });

  it("restores a template, also one that is active", async () => {
    const restored = ok({ ...archivedRow, archivedAt: null, updatedAt: aTime });
    const first = await call("restore", { id: archived });
    expect(first).toEqual(restored);
    expect(first.body.result.data.updatedAt > created).toBe(true);
    const again = await call("restore", { id: archived });
    expect(again).toEqual(restored);
    expect(await call("getByDay", { dayNumber: 3 })).toEqual(
      ok({ ...again.body.result.data, template_exercises: [archivedBench] })
    );
  });

  describe("duplicate", () => {
    it.each([
      ["a template", push, [pushBench, pushPlank]],
      ["an archived template as an active one", archived, [archivedBench]],
      ["a template without exercises", empty, []],
    ])("copies %s", async (_, source, rows) => {
      const before = await stored();
      const answer = await call("duplicate", { id: source, newDayNumber: 7, newName: " Copy " });
      expect(answer).toEqual(
        ok({
          ...template({ id: anId, name: "Copy", dayNumber: 7 }),
          createdAt: aTime,
          updatedAt: aTime,
        })
      );
      const { id: templateId } = answer.body.result.data;
      expect(templateId).not.toBe(source);
      expect(await call("getById", { id: templateId })).toEqual(
        ok({
          ...answer.body.result.data,
          template_exercises: rows.map((row) => ({ ...row, id: anId, templateId })),
        })
      );
      const after = await stored();
      expect(after.templates.filter((row) => row.id !== templateId)).toEqual(before.templates);
      expect(after.rows.filter(({ row }) => row.templateId !== templateId)).toEqual(before.rows);
    });
  });

  describe("refusals", () => {
    const calls: Array<[string, (template: string) => unknown]> = [
      ["getById", (id) => ({ id })],
      ["update", (id) => ({ id, data: { name: "Mine now", exercises: [] } })],
      ["archive", (id) => ({ id })],
      ["restore", (id) => ({ id })],
      ["duplicate", (id) => ({ id, newDayNumber: 1, newName: "Mine now" })],
    ];

    it.each(calls)("%s does not find an unknown or another athlete's template", async (path, input) => {
      const before = await stored();
      expect(await call(path, input(unknown))).toEqual(notFound(path));
      expect(await call(path, input(foreign))).toEqual(notFound(path));
      expect(await stored()).toEqual(before);
    });

    it.each<[string, unknown]>([
      ["getAll", undefined],
      ["getByDay", { dayNumber: 2 }],
      ["create", { name: "Mine now", dayNumber: 1 }],
      ...calls.map(([path, input]): [string, unknown] => [path, input(push)]),
    ])("%s needs a signed-in athlete", async (path, input) => {
      const before = await stored();
      expect(await call(path, input, null)).toEqual(signedOut(path));
      expect(await stored()).toEqual(before);
    });

    type Issue = Record<string, unknown> & { path: Array<string | number>; message: string };
    const uuid = { validation: "uuid", code: "invalid_string", message: "Invalid uuid", path: ["id"] };
    const dayTooHigh = (field: string) => ({
      code: "too_big",
      maximum: 7,
      type: "number",
      inclusive: true,
      exact: false,
      message: "Number must be less than or equal to 7",
      path: [field],
    });
    const dayNotWhole = (path: string[]) => ({
      code: "invalid_type",
      expected: "integer",
      received: "float",
      message: "Expected integer, received float",
      path,
    });
    const noName = (path: string[]) => ({
      code: "too_small",
      minimum: 1,
      type: "string",
      inclusive: true,
      exact: false,
      message: "Enter a name",
      path,
    });
    it.each<[string, unknown, Issue[]]>([
      ["getAll", { includeArchived: "yes" }, [
        {
          code: "invalid_type",
          expected: "boolean",
          received: "string",
          path: ["includeArchived"],
          message: "Expected boolean, received string",
        },
      ]],
      ["getByDay", { dayNumber: 8 }, [dayTooHigh("dayNumber")]],
      ["getById", { id: "x" }, [uuid]],
      ["create", { name: " ", dayNumber: 8 }, [noName(["name"]), dayTooHigh("dayNumber")]],
      ["create", { name: "Legs", dayNumber: 1.5 }, [dayNotWhole(["dayNumber"])]],
      ["update", { id: push, data: { dayNumber: 1.5 } }, [dayNotWhole(["data", "dayNumber"])]],
      [
        "create",
        { name: "Legs", dayNumber: 1, exercises: [{ ...benchInput, repsMin: 12 }] },
        [
          {
            code: "custom",
            path: ["exercises", 0, "repsMax"],
            message: "Rep max must be at least rep min",
          },
        ],
      ],
      // The position is never filled in: it must be sent.
      [
        "create",
        { name: "Legs", dayNumber: 1, exercises: [{ ...benchInput, orderIndex: undefined }] },
        [
          {
            code: "invalid_type",
            expected: "number",
            received: "undefined",
            path: ["exercises", 0, "orderIndex"],
            message: "Required",
          },
        ],
      ],
      ["update", { id: push, data: { name: "" } }, [noName(["data", "name"])]],
      ["archive", { id: "x" }, [uuid]],
      ["restore", { id: "x" }, [uuid]],
      [
        "duplicate",
        { id: push, newDayNumber: 8, newName: "Copy" },
        [dayTooHigh("newDayNumber")],
      ],
    ])("%s refuses bad input: %j", async (path, input, issues) => {
      const before = await stored();
      const fieldErrors: Record<string, string[]> = {};
      for (const issue of issues) (fieldErrors[issue.path[0]] ??= []).push(issue.message);
      expect(await call(path, input)).toEqual(
        refusal(path, {
          code: "BAD_REQUEST",
          httpStatus: 400,
          rpc: -32600,
          message: JSON.stringify(issues, null, 2),
          zodError: { formErrors: [], fieldErrors },
        })
      );
      expect(await stored()).toEqual(before);
    });
  });

  // The first statements of each procedure succeed and a later one fails.
  describe("saves nothing when a later statement fails", () => {
    const failing: Array<[string, object[], Parameters<typeof refusal>[1]]> = [
      [
        "the same exercise and mode twice",
        [benchInput, { ...benchInput, orderIndex: 1 }],
        {
          code: "CONFLICT",
          httpStatus: 409,
          rpc: -32009,
          domainErrorCode: "EXERCISE_REPEATED",
          message: "A template can have an exercise only once in each mode",
        },
      ],
      [
        "an unknown exercise",
        [benchInput, { ...benchInput, orderIndex: 1, exerciseId: unknown }],
        {
          code: "NOT_FOUND",
          httpStatus: 404,
          rpc: -32004,
          domainErrorCode: "EXERCISE_NOT_AVAILABLE",
          message: "An exercise of this template is not available",
        },
      ],
    ];

    it.each(failing)("create with %s", async (_, rows, reason) => {
      const before = await stored();
      expect(
        await call("create", { name: "Half", dayNumber: 1, exercises: rows })
      ).toEqual(refusal("create", reason));
      expect(await stored()).toEqual(before);
    });

    it.each(failing)("update with %s", async (_, rows, reason) => {
      const before = await stored();
      expect(
        await call("update", { id: push, data: { name: "Half", exercises: rows } })
      ).toEqual(refusal("update", reason));
      expect(await stored()).toEqual(before);
    });

    it("duplicate", async () => {
      // Copying the exercise rows needs a share of this lock.
      const holder = await outside.pool.connect();
      try {
        await holder.query("begin");
        await holder.query("select 1 from exercises where id = $1 for update", [bench]);
        const log = vi.spyOn(console, "error").mockImplementation(() => {});
        const before = await stored();
        const input = { id: push, newDayNumber: 1, newName: "Half" };
        expect(await call("duplicate", input)).toEqual(unexpected("duplicate"));
        expect(await stored()).toEqual(before);
        expect(log.mock.calls).toEqual([
          [
            "tRPC failed",
            expect.objectContaining({
              path: "template.duplicate",
              sqlState: "55P03",
              constraint: null,
            }),
          ],
        ]);
      } finally {
        await holder.query("rollback");
        holder.release();
      }
    });
  });
});
