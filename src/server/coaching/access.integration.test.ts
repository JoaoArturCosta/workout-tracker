import { eq, sql } from "drizzle-orm";
import { Effect } from "effect";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { coachingRelationships } from "@/lib/db/schema";
import { Db, Tx } from "@/server/effect/db";
import type { DatabaseError } from "@/server/effect/errors";
import { createTestRuntime } from "@/server/effect/testing";
import {
  clientIdInput,
  findCoach,
  findSubject,
  writeAsCoach,
  type LockedSubject,
} from "./access";
import {
  COACHES,
  createWorld,
  RELATIONSHIPS,
  START_DATE,
  type Person,
  type Relationship,
  type RelationshipName,
} from "./testing/world";

describe.skipIf(!process.env.TEST_DATABASE_URL)("coaching access", () => {
  const { runtime, db, pool } = process.env.TEST_DATABASE_URL
    ? createTestRuntime()
    : ({} as ReturnType<typeof createTestRuntime>);
  const world = createWorld(db, "c1000000");
  const { person, relationship } = world;

  beforeEach(world.seed);
  afterAll(async () => {
    await world.clean();
    await pool.end();
  });

  const coachNamed = async (name: Person) => {
    const coach = await findCoach(db, person[name]);
    if (!coach) throw new Error(`${name} is not a coach`);
    return coach;
  };
  const unchecked = (id: string) => clientIdInput.parse(id);
  const write = async <A>(
    coach: Person,
    client: string,
    run: (subject: LockedSubject) => Effect.Effect<A, DatabaseError, Tx>
  ) => {
    const checked = await coachNamed(coach);
    return runtime.runPromise(
      Effect.flatMap(Db, (db) =>
        db.transaction(writeAsCoach(checked, unchecked(client), run))
      ).pipe(Effect.catchTag("AccessError", ({ code }) => Effect.succeed(code)))
    );
  };

  /** Every coach with every person, and the Active relationship if there is one. */
  const pairs = COACHES.flatMap((coach) =>
    [...(Object.keys(person) as Person[]), "unknown" as const].map((client) => {
      const active = (
        Object.entries(RELATIONSHIPS) as [RelationshipName, Relationship][]
      ).find(
        ([, row]) =>
          row.coach === coach && row.client === client && row.status === "Active"
      );
      return {
        coach,
        client,
        clientId: client === "unknown" ? world.unknown : person[client],
        expected: active
          ? {
              athleteId: person[client as Person],
              since: START_DATE,
              actor: {
                kind: "coach",
                coachId: person[coach],
                relationshipId: relationship[active[0]],
              },
            }
          : null,
      };
    })
  );

  it("has pairs that are Active and pairs that are not", () => {
    expect(pairs.filter(({ expected }) => expected)).toHaveLength(3);
    expect(pairs.filter(({ expected }) => !expected).length).toBeGreaterThan(50);
  });

  it("finds a coach only for an account with a coach profile", async () => {
    expect(await findCoach(db, person.coachNone)).toMatchObject({ id: person.coachNone });
    expect(await findCoach(db, person.solo)).toBeNull();
    expect(await findCoach(db, world.unknown)).toBeNull();
  });

  it("lets a coach read an Active client and nobody else", async () => {
    for (const { coach, client, clientId, expected } of pairs) {
      const subject = await findSubject(db, await coachNamed(coach), unchecked(clientId));
      expect(subject && { ...subject }, `${coach} reads ${client}`).toEqual(expected);
    }
  });

  it("lets a coach write to an Active client and nobody else", async () => {
    for (const { coach, client, clientId, expected } of pairs) {
      const answer = await write(coach, clientId, (subject) =>
        Effect.succeed({ ...subject })
      );
      expect(answer, `${coach} writes to ${client}`).toEqual(
        expected ?? "CLIENT_NOT_FOUND"
      );
    }
  });

  // Raw SQL accepts any value, so the compiler does not stop this one.
  it("keeps an unchecked id closed when it reaches raw SQL or a string", async () => {
    const sealed = unchecked(person.client);
    expect(`${JSON.stringify(sealed)} ${String(sealed)}`).not.toContain(person.client);
    await expect(
      db.execute(sql`select 1 from users where id = ${sealed}`)
    ).rejects.toMatchObject({ cause: { code: "22P02" } });
  });

  const end = { status: "Ended", endedAt: new Date() } as const;
  const isActive = eq(coachingRelationships.id, relationship.active);

  it("refuses a write after an earlier check has gone stale", async () => {
    const before = await findSubject(
      db,
      await coachNamed("coachActive"),
      unchecked(person.client)
    );
    expect(before).not.toBeNull();
    await db.update(coachingRelationships).set(end).where(isActive);

    let ran = false;
    const answer = await write("coachActive", person.client, () =>
      Effect.sync(() => void (ran = true))
    );
    expect(answer).toBe("CLIENT_NOT_FOUND");
    expect(ran).toBe(false);
  });

  it("makes a write wait for an end that is not committed, and then refuses it", async () => {
    let ran = false;
    const client = await pool.connect();
    try {
      const { rows } = await client.query("select pg_backend_pid() as pid");
      await client.query("begin");
      await client.query(
        "update coaching_relationships set status = 'Ended', ended_at = now() where id = $1",
        [relationship.active]
      );
      const answer = write("coachActive", person.client, () =>
        Effect.sync(() => void (ran = true))
      );
      await untilBlockedBy(rows[0].pid);
      await client.query("commit");
      expect(await answer).toBe("CLIENT_NOT_FOUND");
      expect(ran).toBe(false);
    } finally {
      client.release(true);
    }
  });

  it("holds the relationship until the write is committed", async () => {
    const seen: string[] = [];
    let ended: Promise<unknown> | undefined;
    await write("coachActive", person.client, () =>
      Effect.gen(function* () {
        const tx = yield* Tx;
        const { rows } = yield* tx.run((q) =>
          q.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`)
        );
        ended = db
          .update(coachingRelationships)
          .set(end)
          .where(isActive)
          .then(() => seen.push("ended"));
        yield* Effect.promise(() => untilBlockedBy(rows[0].pid));
        seen.push("written");
      })
    );
    await ended;
    expect(seen).toEqual(["written", "ended"]);
  });

  const untilBlockedBy = async (pid: number) => {
    for (let attempt = 0; attempt < 200; attempt++) {
      const { rows } = await pool.query(
        "select 1 from pg_stat_activity where $1 = any(pg_blocking_pids(pid))",
        [pid]
      );
      if (rows.length > 0) return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error("Nobody waited for the relationship");
  };
});
