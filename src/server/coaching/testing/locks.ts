import type { Pool } from "pg";

/** Waits until another connection waits for a lock that `pid` holds. */
export async function untilBlockedBy(pool: Pool, pid: number) {
  for (let attempt = 0; attempt < 200; attempt++) {
    const { rows } = await pool.query(
      "select 1 from pg_stat_activity where $1 = any(pg_blocking_pids(pid))",
      [pid]
    );
    if (rows.length > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("Nobody waited for the lock");
}

/** Makes the statement fail that waits for a lock of `pid`: its connection is lost. */
export async function failBlockedBy(pool: Pool, pid: number) {
  await untilBlockedBy(pool, pid);
  await pool.query(
    "select pg_terminate_backend(pid) from pg_stat_activity where $1 = any(pg_blocking_pids(pid))",
    [pid]
  );
}
