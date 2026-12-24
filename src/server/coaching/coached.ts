import { sql } from "drizzle-orm";

import { coachingRelationships, workoutTemplates } from "@/lib/db/schema";

/**
 * A template is Coached while the relationship it was written in is Active. Nothing
 * stores this, so an end or a new accept needs no write to the templates. Use it in a
 * query over `workoutTemplates`.
 */
export const isCoached = sql<boolean>`exists (
  select 1 from ${coachingRelationships}
  where ${coachingRelationships.id} = ${workoutTemplates.coachRelationshipId}
    and ${coachingRelationships.status} = 'Active'
)`;
