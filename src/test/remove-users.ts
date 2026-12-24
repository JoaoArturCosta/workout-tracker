import { inArray } from "drizzle-orm";

import type { Database } from "@/lib/db";
import { exercises, users } from "@/lib/db/schema";

/**
 * Removes the accounts of a test and then their exercises. An exercise outlives its
 * owner, because the workouts of other people may name it.
 */
export const removeUsers = (db: Database, ids: string[]) =>
  db.transaction(async (tx) => {
    const own = await tx
      .select({ id: exercises.id })
      .from(exercises)
      .where(inArray(exercises.userId, ids));
    await tx.delete(users).where(inArray(users.id, ids));
    await tx.delete(exercises).where(
      inArray(
        exercises.id,
        own.map(({ id }) => id)
      )
    );
  });
