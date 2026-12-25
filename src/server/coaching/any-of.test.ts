import { eq } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { expect, it } from "vitest";

import { dailyCheckins } from "@/lib/db/schema";
import { anyOf } from "./any-of";

const text = (condition: ReturnType<typeof anyOf>) =>
  new PgDialect().sqlToQuery(condition).sql;

it("matches no row for nothing, and for a condition that is undefined", () => {
  const steps = eq(dailyCheckins.steps, 1);
  expect(text(anyOf([]))).toBe("false");
  expect(text(anyOf([undefined]))).toBe("(false or false)");
  expect(text(anyOf([steps, undefined]))).toBe(
    '(false or "daily_checkins"."steps" = $1 or false)'
  );
});
