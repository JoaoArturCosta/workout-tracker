import { eq } from "drizzle-orm";
import { DateTime, Effect } from "effect";

import { coachingRelationships } from "@/lib/db/schema";
import { Tx } from "@/server/effect/db";
import type { LockedSubject } from "./access";

/** Ends a row that this transaction has locked and seen Active. */
const endLocked = (relationshipId: string, endedBy: string) =>
  Effect.gen(function* () {
    const tx = yield* Tx;
    const endedAt = yield* DateTime.nowAsDate;
    yield* tx.run((q) =>
      q
        .update(coachingRelationships)
        .set({ status: "Ended", endedAt, endedBy })
        .where(eq(coachingRelationships.id, relationshipId))
    );
    return { ok: true as const };
  });

export const endAsCoach = ({ actor }: LockedSubject) =>
  endLocked(actor.relationshipId, actor.coachId);
