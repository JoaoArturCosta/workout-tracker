import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";

import type { Database } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { createTestDatabase } from "@/test/db";
import { removeUsers } from "@/test/remove-users";
import {
  createTestContext,
  createUnauthenticatedTestContext,
} from "@/test/server-context";
import { preferencesRouter } from "./preferences";

const me = "71000000-0000-4000-8000-000000000001";
const them = "71000000-0000-4000-8000-000000000002";
const nobody = "71000000-0000-4000-8000-000000000003";

describe.skipIf(!process.env.TEST_DATABASE_URL)("preferences router", () => {
  let db: Database;
  let pool: ReturnType<typeof createTestDatabase>["pool"];

  beforeAll(() => {
    ({ db, pool } = createTestDatabase());
  });
  const clean = () => removeUsers(db, [me, them]);
  beforeEach(async () => {
    await clean();
    await db.insert(users).values([
      { id: me, email: "me-preferences@example.test" },
      { id: them, email: "them-preferences@example.test" },
    ]);
  });
  afterAll(async () => {
    await clean();
    await pool.end();
  });

  const as = (userId: string) =>
    preferencesRouter.createCaller(createTestContext({ db, userId }));

  it("starts with nothing chosen", async () => {
    expect(await as(me).get()).toEqual({ locale: null, timeZone: null });
  });

  it("stores each value without touching the other or another user", async () => {
    expect(await as(me).setLocale({ locale: "pt-PT" })).toEqual({
      locale: "pt-PT",
      timeZone: null,
    });
    await as(me).setTimeZone({ timeZone: "Europe/Lisbon" });
    await as(me).setLocale({ locale: "en" });
    expect(await as(me).get()).toEqual({ locale: "en", timeZone: "Europe/Lisbon" });
    expect(await as(them).get()).toEqual({ locale: null, timeZone: null });
  });

  it("answers null for a stored language that the app no longer has", async () => {
    await db.update(users).set({ locale: "fr" }).where(eq(users.id, me));
    expect(await as(me).get()).toEqual({ locale: null, timeZone: null });
  });

  it("refuses signed-out requests", async () => {
    const caller = preferencesRouter.createCaller(createUnauthenticatedTestContext(db));
    const refused = { code: "UNAUTHORIZED" };
    await expect(caller.get()).rejects.toMatchObject(refused);
    await expect(caller.setLocale({ locale: "en" })).rejects.toMatchObject(refused);
    await expect(caller.setTimeZone({ timeZone: "UTC" })).rejects.toMatchObject(refused);
  });

  it("refuses a language it does not have", async () => {
    await expect(as(me).setLocale({ locale: "fr" as never })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
  });

  // Postgres reads the sign of "+01:00" the other way round.
  it.each(["+01:00", "Nope", "", "A".repeat(65)])(
    "refuses the time zone %j",
    async (timeZone) => {
      await expect(as(me).setTimeZone({ timeZone })).rejects.toMatchObject({
        code: "BAD_REQUEST",
      });
    }
  );

  it("answers for an account whose row is gone", async () => {
    expect(await as(nobody).get()).toEqual({ locale: null, timeZone: null });
    const missing = { code: "NOT_FOUND" };
    await expect(as(nobody).setLocale({ locale: "en" })).rejects.toMatchObject(missing);
    await expect(as(nobody).setTimeZone({ timeZone: "UTC" })).rejects.toMatchObject(missing);
  });
});
