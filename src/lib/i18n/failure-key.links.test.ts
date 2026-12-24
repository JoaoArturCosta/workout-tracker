import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SESSION_ID } from "@/lib/offline-workouts/fixtures";
import { failureKey } from "./failure-key";

/** The app's own client as a production build has it, with its real links. */
async function productionClient() {
  vi.stubEnv("DEV", false);
  return (await import("@/lib/trpc")).trpcClient;
}
type Client = Awaited<ReturnType<typeof productionClient>>;

const answer = (body: unknown, status: number) =>
  vi.stubGlobal("fetch", async () =>
    typeof body === "string"
      ? new Response(body, { status, headers: { "content-type": "text/plain" } })
      : Response.json(body, { status })
  );

const read = (client: Client) => client.session.getById.query({ sessionId: SESSION_ID });
const failureOf = (request: Promise<unknown>) =>
  request.then(() => expect.unreachable(), (error: unknown) => error);

const consoles = ["debug", "info", "log", "warn", "error"] as const;
const logged = () =>
  consoles.flatMap((method) => vi.mocked(console[method]).mock.calls);

beforeEach(() => {
  for (const method of consoles) vi.spyOn(console, method).mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe.each([
  ["a batched read", read],
  ["a command sent alone", (client: Client) =>
    client.template.archive.mutate({ id: SESSION_ID }, { context: { skipBatch: true } })],
])("%s", (_name, request) => {
  it.each([504, 500, 404, 413, 200])("got an answer, when it is text with %i", async (status) => {
    answer("An error occurred with this application", status);
    const error = await failureOf(request(await productionClient()));
    expect(failureKey(error)).toBe("unexpected");
    expect(failureKey(error, { fallback: "startFailed" })).toBe("startFailed");
  });

  it.each([
    ["JSON that is not ours", 504, { message: "invented" }],
    ["JSON that is not ours", 502, { message: "invented" }],
    ["JSON that is not ours", 200, { message: "invented" }],
    ["an empty list", 502, []],
    ["empty", 502, ""],
  ])("got an answer, when it is %s with %i", async (_body, status, body) => {
    answer(body, status);
    const error = await failureOf(request(await productionClient()));
    expect(failureKey(error)).toBe("unexpected");
    expect(failureKey(error, { fallback: "startFailed" })).toBe("startFailed");
  });

  it("got an answer, when the connection broke in the middle of it", async () => {
    const body = new ReadableStream({ start: (stream) => stream.error(new TypeError("network error")) });
    vi.stubGlobal("fetch", async () => new Response(body, { status: 200 }));
    const error = await failureOf(request(await productionClient()));
    expect(failureKey(error)).toBe("unexpected");
  });

  it("got none, when the request failed", async () => {
    vi.stubGlobal("fetch", async () => { throw new TypeError("Failed to fetch"); });
    const error = await failureOf(request(await productionClient()));
    expect(failureKey(error)).toBe("unreachable");
  });

  it("logs nothing by itself, so no input", async () => {
    answer({ error: { message: "x", code: -32603, data: { code: "INTERNAL_SERVER_ERROR", httpStatus: 500 } } }, 500);
    await failureOf(request(await productionClient()));
    expect(logged()).toEqual([]);
  });
});

it("logs nothing of the answer that came with a failed one", async () => {
  const failed = {
    error: {
      message: "Failed query: insert into sets values (61.5)",
      code: -32603,
      data: { code: "INTERNAL_SERVER_ERROR", httpStatus: 500, domainErrorCode: "23505" },
    },
  };
  answer([failed, { result: { data: { templateName: "Invented Push", externalLoadKg: 61.5 } } }], 207);
  const client = await productionClient();
  const [error, good] = await Promise.all([
    failureOf(read(client)),
    client.session.getCurrent.query(),
  ]);
  expect(good).toMatchObject({ templateName: "Invented Push" });
  expect(failureKey(error)).toBe("unexpected");
  expect(logged()).toEqual([
    [{ code: "INTERNAL_SERVER_ERROR", httpStatus: 500, domainErrorCode: "23505" }],
  ]);
});
