import type { RouterOutputs } from "@/lib/trpc";

export type InboxRow = RouterOutputs["coach"]["reviews"]["inbox"][number];
export type InboxWeek = NonNullable<InboxRow["week"]>;

const GROUP_OF = {
  ready: "ready",
  changed: "ready",
  unpublished: "ready",
  waiting: "waiting",
  reviewed: "upToDate",
} as const satisfies Record<InboxWeek["status"], string>;

export const groupOf = ({ week }: InboxRow) => (week ? GROUP_OF[week.status] : "upToDate");

/**
 * Where a coach goes on after they marked a week: down the inbox from this client, whose
 * older weeks come first, and then from its top. So a client whom they passed over is not
 * offered after every mark. The marked week itself is not offered, also if it changed.
 */
export const nextToReview = (rows: InboxRow[], marked: { clientId: string; weekStart: string }) => {
  // It is not there if the coaching ended in the meantime.
  const own = Math.max(rows.findIndex(({ clientId }) => clientId === marked.clientId), 0);
  for (const row of [...rows.slice(own), ...rows.slice(0, own)]) {
    if (!row.week || groupOf(row) !== "ready") continue;
    const week = [row.week, ...row.older].find(
      ({ weekStart }) => row.clientId !== marked.clientId || weekStart !== marked.weekStart
    );
    if (week) return { clientId: row.clientId, name: row.name, weekStart: week.weekStart };
  }
  return null;
};
