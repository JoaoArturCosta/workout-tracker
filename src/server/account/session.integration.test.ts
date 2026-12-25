import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { ACCOUNT_HEADER } from "@/lib/account-header";
import type { Database } from "@/lib/db";
import * as schema from "@/lib/db/schema";
import { coachProfiles, coachingRelationships, deletedAccounts, users } from "@/lib/db/schema";
import { encodeSessionToken, sessionCookieName } from "@/server/auth/session-cookie";
import { ownDatabase } from "@/test/scratch-database";

const origin = "https://workouts.test";
const secret = "secret";
const env = vi.hoisted(() => ({
  NEXTAUTH_SECRET: "secret",
  NEXTAUTH_URL: "https://workouts.test",
  GOOGLE_CLIENT_ID: "id",
  GOOGLE_CLIENT_SECRET: "secret",
  NODE_ENV: "production",
  DELETED_ACCOUNT_WIPE: true,
}));
vi.mock("@/env.mjs", () => ({ env }));
/** The app has one pool for good. Here each test chooses where it goes. */
const target = vi.hoisted(() => ({ db: undefined as unknown }));
vi.mock("@/lib/db", async () => ({
  ...(await vi.importActual<object>("@/lib/db/schema")),
  db: new Proxy({}, {
    get: (_, key) => Reflect.get(target.db as object, key),
    getPrototypeOf: () => Reflect.getPrototypeOf(target.db as object),
  }),
}));
const { appRouter } = await import("@/server/api/root");
const { createTRPCContext } = await import("@/server/api/trpc");
const { handleAuth } = await import("@/server/auth/config");

const id = (n: number) => `cb000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const here = id(1);
const deleted = id(2);
const restored = id(3);
const unknown = id(4);
/** A coach whom the script removed, and someone who only has no address. */
const removed = id(5);
const nameless = id(6);

const name = sessionCookieName(origin);
const cookieOf = async (userId: string) =>
  `${name}=${await encodeSessionToken({ userId, sub: userId, name: "N" }, secret)}`;
/** As a browser sends one that was too long for a single cookie. */
const splitCookieOf = async (userId: string) => {
  const value = (await cookieOf(userId)).slice(name.length + 1);
  return `other=1; ${name}.1=${value.slice(90)}; ${name}.0=${value.slice(0, 90)}`;
};

const call = async (paths: string, headers: Record<string, string>, init: RequestInit = {}) => {
  const response = await fetchRequestHandler({
    endpoint: "/api/trpc",
    router: appRouter,
    req: new Request(`${origin}/api/trpc/${paths}`, {
      headers: { "content-type": "application/json", ...headers },
      ...init,
    }),
    createContext: ({ req }) => createTRPCContext(req.headers),
  });
  const body = await response.json();
  return { status: response.status, error: (body[0] ?? body).error?.data ?? null };
};
const session = async (cookie: string) => {
  const response = await handleAuth(
    new Request(`${origin}/api/auth/session`, { headers: { cookie } })
  );
  const set = response.headers.getSetCookie();
  return {
    status: response.status,
    body: response.ok ? await response.json() : null,
    cleared: set.filter((one) => /max-age=0/i.test(one)).map((one) => one.split("=")[0]),
    set,
  };
};

describe.skipIf(!process.env.TEST_DATABASE_URL)("a session after its account", () => {
  let own: Awaited<ReturnType<typeof ownDatabase>>;
  let errors: ReturnType<typeof vi.spyOn>;
  let reads: string[];

  beforeAll(async () => {
    own = await ownDatabase(`account_session_${process.pid}`);
    await own.db.insert(users).values([
      { id: here, email: "here@session.invalid" },
      { id: restored, email: "restored@session.invalid" },
      { id: removed, removedAt: new Date() },
      { id: nameless },
    ]);
    await own.db.insert(coachProfiles).values({ userId: removed, displayName: "Removed" });
    await own.db.insert(deletedAccounts).values([{ userId: deleted }, { userId: restored }]);
  }, 60_000);
  afterAll(() => own?.remove());

  beforeEach(() => {
    errors = vi.spyOn(console, "error").mockImplementation(() => {});
    reads = [];
    target.db = drizzle(own.pool, {
      schema,
      logger: { logQuery: (query) => reads.push(query) },
    }) as Database;
  });
  afterEach(() => {
    env.DELETED_ACCOUNT_WIPE = true;
    vi.restoreAllMocks();
  });

  const unauthorized = { code: "UNAUTHORIZED", domainErrorCode: null };

  describe("with a deletion record", () => {
    it.each([
      ["a read", "template.getAll", {}],
      ["a read that needs nobody signed in", "exercise.getAll?input=%7B%7D", {}],
      ["several reads at once", "template.getAll,exercise.getAll?batch=1&input=%7B%7D", {}],
      ["the feedback of a client", "checkin.reviews?input=%7B%22date%22%3Anull%7D", {}],
      ["the inbox of a coach", "coach.reviews.inbox", {}],
      ["a write", "account.delete", { method: "POST", body: "{}" }],
    ])("answers %s with the code and the id", async (_, path, init) => {
      const answer = await call(path, { cookie: await cookieOf(deleted) }, init);
      expect(answer.status).toBe(401);
      expect(answer.error).toMatchObject({
        code: "UNAUTHORIZED",
        domainErrorCode: "ACCOUNT_DELETED",
        deletedAccountId: deleted,
      });
    });

    // The cookie is how the device hears of it again, if a page closed before it noted it.
    it.each([
      ["a whole cookie", cookieOf],
      ["a split cookie", splitCookieOf],
    ])("says so each time to a device that asks for its session with %s", async (_, send) => {
      const cookie = await send(deleted);
      for (const time of [1, 2]) {
        const answer = await session(cookie);
        expect(answer, `time ${time}`).toMatchObject({
          status: 200,
          body: { code: "ACCOUNT_DELETED", accountId: deleted },
          // Not cleared, and not renewed either.
          set: [],
        });
        expect(answer.body).not.toHaveProperty("user");
      }
    });

    it("says nothing while the wipe is turned off, and says it when it is on again", async () => {
      env.DELETED_ACCOUNT_WIPE = false;
      const cookie = await splitCookieOf(deleted);
      expect(await call("template.getAll", { cookie })).toMatchObject({
        status: 401,
        error: unauthorized,
      });
      const answer = await session(cookie);
      expect(answer).toMatchObject({ status: 200, body: null, set: [] });
      expect(errors).not.toHaveBeenCalled();

      env.DELETED_ACCOUNT_WIPE = true;
      expect((await session(cookie)).body).toEqual({
        code: "ACCOUNT_DELETED",
        accountId: deleted,
      });
      expect((await call("template.getAll", { cookie })).error.deletedAccountId).toBe(deleted);
    });
  });

  it("signs out an account that is gone without a record, without saying why, and logs it", async () => {
    const cookie = await splitCookieOf(unknown);
    const answer = await call("template.getAll", { cookie });
    expect(answer).toMatchObject({ status: 401, error: unauthorized });
    expect(answer.error.deletedAccountId ?? null).toBeNull();
    // What needs nobody signed in still works.
    expect((await call("exercise.getAll?input=%7B%7D", { cookie })).status).toBe(200);

    errors.mockClear();
    expect(await session(cookie)).toMatchObject({
      status: 200,
      body: null,
      cleared: expect.arrayContaining([`${name}.0`, `${name}.1`]),
    });
    expect(errors).toHaveBeenCalledWith(expect.stringContaining("no deletion record"), {
      userId: unknown,
    });
    for (const cleared of (await session(cookie)).set) {
      // A browser ignores a change of a __Secure- cookie without these.
      expect(cleared).toMatch(/; path=\//i);
      expect(cleared).toMatch(/; secure/i);
    }
  });

  describe("of a removed coach", () => {
    it.each([
      ["a read", "template.getAll", undefined],
      ["the client list", "coach.clients.list", undefined],
      ["the inbox", "coach.reviews.inbox", undefined],
      ["the feedback they got", "checkin.reviews?input=%7B%22date%22%3Anull%7D", undefined],
      ["a new invite", "coach.invites.create", { label: "Ana", startDate: "2027-01-04", checkinWeekday: 1 }],
      ["a deletion", "account.delete", {}],
    ])("refuses %s, and says nothing about a deletion", async (_, path, body) => {
      const cookie = await splitCookieOf(removed);
      const init = body && { method: "POST", body: JSON.stringify(body) };
      const answer = await call(path, { cookie }, init);
      expect(answer).toMatchObject({ status: 401, error: unauthorized });
      expect(answer.error.deletedAccountId ?? null).toBeNull();
      expect(await own.db.select().from(coachingRelationships)).toEqual([]);
      expect(await own.db.select().from(deletedAccounts)).toHaveLength(2);
    });

    it("ends the session, never renews it, and logs one line", async () => {
      const answer = await session(await splitCookieOf(removed));
      expect(answer).toMatchObject({ status: 200, body: null });
      expect(answer.cleared.sort()).toEqual([`${name}.0`, `${name}.1`]);
      expect(answer.set).toHaveLength(2);
      expect(errors.mock.calls).toEqual([["Signed out a removed coach", { userId: removed }]]);
      // Nothing about them is asked but the row.
      expect(reads).toHaveLength(1);
    });
  });

  it("keeps someone without an address signed in, whom nobody removed", async () => {
    const cookie = await cookieOf(nameless);
    expect((await call("template.getAll", { cookie })).status).toBe(200);
    const answer = await session(cookie);
    expect(answer.body.user.id).toBe(nameless);
    expect(answer.cleared).toEqual([]);
    expect(errors).not.toHaveBeenCalled();
  });

  it("signs out an id that no account can have, and asks nothing about it", async () => {
    const cookie = await cookieOf("not-a-uuid");
    expect(await call("template.getAll", { cookie })).toMatchObject({ error: unauthorized });
    expect(await session(cookie)).toMatchObject({ status: 200, body: null, cleared: [name] });
    expect(reads).toEqual([]);
  });

  it("lets nobody keep a copy of an answer about a session that is not to be used", async () => {
    const cacheOf = async (userId: string) => {
      const headers = { cookie: await cookieOf(userId) };
      const response = await handleAuth(new Request(`${origin}/api/auth/session`, { headers }));
      return [response.status, response.headers.get("cache-control")];
    };
    const never = "private, no-store";
    for (const userId of [deleted, unknown, removed]) {
      expect(await cacheOf(userId)).toEqual([200, never]);
    }
    env.DELETED_ACCOUNT_WIPE = false;
    expect(await cacheOf(deleted)).toEqual([200, never]);
    const pool = new Pool({ connectionString: "postgresql://nobody@127.0.0.1:1/none" });
    target.db = drizzle(pool, { schema });
    expect(await cacheOf(here)).toEqual([503, never]);
    await pool.end();
  });

  it("knows a restored account by its row, whatever the record says", async () => {
    const cookie = await cookieOf(restored);
    expect((await call("template.getAll", { cookie })).status).toBe(200);
    const answer = await session(cookie);
    expect(answer.body.user.id).toBe(restored);
    expect(answer.cleared).toEqual([]);
  });

  it("does not tell the tab of one person about the deleted account of another", async () => {
    // The browser got the cookie of the deleted account in another tab.
    const other = { cookie: await cookieOf(deleted), [ACCOUNT_HEADER]: here };
    expect(await call("template.getAll", other)).toMatchObject({ error: unauthorized });
    const same = { cookie: await cookieOf(deleted), [ACCOUNT_HEADER]: deleted };
    expect((await call("template.getAll", same)).error.deletedAccountId).toBe(deleted);
  });

  it("reads the user once for each request, and nothing for a signed-out one", async () => {
    const cookie = await cookieOf(here);
    expect((await session(cookie)).body.user.id).toBe(here);
    expect(reads).toHaveLength(1);
    reads.length = 0;
    await createTRPCContext(new Headers({ cookie }));
    expect(reads).toHaveLength(1);
    reads.length = 0;
    await session("other=1");
    await createTRPCContext(new Headers());
    expect(reads).toEqual([]);
  });

  describe("without an answer from the database", () => {
    const expectNothingLost = async (userId: string) => {
      const cookie = await splitCookieOf(userId);
      const answer = await call("template.getAll", { cookie });
      expect(answer).toMatchObject({
        status: 503,
        error: { code: "SERVICE_UNAVAILABLE", domainErrorCode: null },
      });
      expect(await session(cookie)).toMatchObject({ status: 503, set: [] });
      expect(errors).toHaveBeenCalledWith("Session check failed", expect.anything());
    };

    it("answers 503 and keeps the cookie when it is down", async () => {
      const pool = new Pool({ connectionString: "postgresql://nobody@127.0.0.1:1/none" });
      target.db = drizzle(pool, { schema });
      await expectNothingLost(here);
      await expectNothingLost(deleted);
      await pool.end();
    });

    it.each([
      ["the account", "users", here],
      ["the deletion record", "deleted_accounts", deleted],
    ])("does the same after 2 seconds when %s takes too long", async (_, table, userId) => {
      const holder = await own.pool.connect();
      try {
        await holder.query(`begin; lock table ${table} in access exclusive mode`);
        const cookie = await splitCookieOf(userId);
        const start = performance.now();
        const [asked, called] = await Promise.all([
          session(cookie),
          call("template.getAll", { cookie }),
        ]);
        // Whatever else the machine does.
        expect(performance.now() - start).toBeLessThan(5_000);
        expect(asked).toMatchObject({ status: 503, body: null, set: [] });
        expect(called).toMatchObject({
          status: 503,
          error: { code: "SERVICE_UNAVAILABLE", domainErrorCode: null },
        });
        expect(errors).toHaveBeenCalledWith("Session check failed", expect.anything());
      } finally {
        await holder.query("rollback");
        holder.release();
      }
      // It answers again, so the wait took nothing away.
      expect((await session(await cookieOf(here))).body.user.id).toBe(here);
    });

    it("does the same when the role may not read the tables", async () => {
      const role = `account_session_${process.pid}`;
      await own.pool.query(`create role ${role} login`);
      const address = new URL(process.env.TEST_DATABASE_URL!);
      address.username = role;
      address.pathname = `account_session_${process.pid}`;
      const pool = new Pool({ connectionString: address.href });
      target.db = drizzle(pool, { schema });
      try {
        await expectNothingLost(here);
        // Row security now hides every row, which looks like an account that is gone.
        await own.pool.query(`grant select on users, deleted_accounts to ${role}`);
        const cookie = await cookieOf(here);
        expect(await session(cookie)).toMatchObject({ status: 200, body: null });
        expect(await call("template.getAll", { cookie })).toMatchObject({ error: unauthorized });
      } finally {
        await pool.end();
        await own.pool.query(`drop owned by ${role}`);
        await own.pool.query(`drop role ${role}`);
      }
    });

    it("keeps everybody signed in before the table of the records is there", async () => {
      await own.pool.query("alter table deleted_accounts rename to later");
      try {
        expect((await session(await cookieOf(here))).body.user.id).toBe(here);
        await expectNothingLost(deleted);
      } finally {
        await own.pool.query("alter table later rename to deleted_accounts");
      }
    });
  });
});
