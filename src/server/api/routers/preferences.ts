import { TRPCError } from "@trpc/server";
import { eq } from "drizzle-orm";
import { z } from "zod";

import type { Database } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { toLocale, type Locale } from "@/lib/i18n/locale";
import { LocaleSchema, TimeZoneSchema } from "@/lib/schemas";
import { createTRPCRouter, protectedProcedure } from "@/server/api/trpc";

export interface Preferences {
  /** Null follows the device. */
  locale: Locale | null;
  timeZone: string | null;
}

const columns = { locale: users.locale, timeZone: users.timeZone };

const toPreferences = (row?: {
  locale: string | null;
  timeZone: string | null;
}): Preferences => ({
  locale: toLocale(row?.locale),
  timeZone: row?.timeZone ?? null,
});

export const preferencesRouter = createTRPCRouter({
  get: protectedProcedure.query(async ({ ctx }) => {
    const [row] = await ctx.db
      .select(columns)
      .from(users)
      .where(eq(users.id, ctx.session.user.id));
    return toPreferences(row);
  }),

  setLocale: protectedProcedure
    .input(z.object({ locale: LocaleSchema }))
    .mutation(({ ctx, input }) => store(ctx.db, ctx.session.user.id, input)),

  setTimeZone: protectedProcedure
    .input(z.object({ timeZone: TimeZoneSchema }))
    .mutation(({ ctx, input }) => store(ctx.db, ctx.session.user.id, input)),
});

async function store(
  db: Database,
  userId: string,
  values: { locale: Locale } | { timeZone: string }
): Promise<Preferences> {
  const [row] = await db
    .update(users)
    .set(values)
    .where(eq(users.id, userId))
    .returning(columns);
  if (!row) throw new TRPCError({ code: "NOT_FOUND" });
  return toPreferences(row);
}
