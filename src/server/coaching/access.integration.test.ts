import { eq, sql } from "drizzle-orm";
import { Effect } from "effect";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { CONSENT_VERSION } from "@/lib/coaching";
import { coachingRelationships } from "@/lib/db/schema";
import { appRouter } from "@/server/api/root";
import { Db, Tx } from "@/server/effect/db";
import type { DatabaseError } from "@/server/effect/errors";
import { createTestRuntime } from "@/server/effect/testing";
import { createTestContext, signedInAs } from "@/test/server-context";
import {
  clientIdInput,
  findCoach,
  findMembership,
  findSubject,
  writeAsClient,
  writeAsCoach,
  type LockedAthlete,
  type LockedSubject,
  type NoSubject,
} from "./access";
import { untilBlockedBy } from "./testing/locks";
import {
  checkinWeekday,
  COACHES,
  createWorld,
  RELATIONSHIPS,
  START_DATE,
  timeZoneOf,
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
    run: (subject: LockedSubject) => Effect.Effect<A, DatabaseError, Tx> & NoSubject<A>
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
              timeZone: timeZoneOf(client as Person),
              checkinWeekday: checkinWeekday(active[0]),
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

  // The compiler allows it, because `Object.assign` takes any object.
  it("cannot be pointed at someone else after the check", async () => {
    const coach = await coachNamed("coachActive");
    const read = await findSubject(db, coach, unchecked(person.client));
    let locked: LockedSubject | undefined;
    await write("coachActive", person.client, (subject) =>
      Effect.sync(() => void (locked = subject))
    );
    const other = { athleteId: person.otherClient, since: "2020-01-01" };
    for (const subject of [read!, locked!]) {
      expect(() => Object.assign(subject, other)).toThrow(TypeError);
      expect(() =>
        Object.assign(subject.actor, { relationshipId: relationship.other })
      ).toThrow(TypeError);
      expect(subject).toMatchObject({
        athleteId: person.client,
        since: START_DATE,
        actor: { relationshipId: relationship.active },
      });
    }
    expect(() => Object.assign(coach, { id: person.coachOther })).toThrow(TypeError);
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
      await untilBlockedBy(pool, rows[0].pid);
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
        yield* Effect.promise(() => untilBlockedBy(pool, rows[0].pid));
        seen.push("written");
      })
    );
    await ended;
    expect(seen).toEqual(["written", "ended"]);
  });

  it("refuses a write that waits too long for a lock, or for one statement", async () => {
    const other = await pool.connect();
    const refusal = (answer: Promise<unknown>) =>
      answer.then(
        () => null,
        (error) => ({ code: error.code, status: error.status, waited: Date.now() - startedAt })
      );
    const asClient = (name: Person, run: () => Effect.Effect<unknown, DatabaseError, Tx>) =>
      runtime.runPromise(
        Effect.flatMap(Db, (db) =>
          db.transaction(writeAsClient(signedInAs(person[name]), () => Effect.asVoid(run())))
        )
      );
    const asCoach = async (run: () => Effect.Effect<unknown, DatabaseError, Tx>) => {
      const coach = await coachNamed("coachOther");
      return runtime.runPromise(
        Effect.flatMap(Db, (db) =>
          db.transaction(
            writeAsCoach(coach, unchecked(person.otherClient), () => Effect.asVoid(run()))
          )
        )
      );
    };
    const ran: string[] = [];
    const note = (name: string) => () => Effect.sync(() => void ran.push(name));
    // It writes first, so the refusal has something to undo.
    const writeThenSleep = () =>
      Effect.gen(function* () {
        const tx = yield* Tx;
        yield* tx.run((q) =>
          q.update(coachingRelationships).set({ clientLabel: "Half a write" }).where(isActive)
        );
        yield* tx.run((q) => q.execute(sql`select pg_sleep(20)`));
      });
    const labelOf = async () =>
      (await db.select().from(coachingRelationships).where(isActive))[0].clientLabel;
    const label = await labelOf();
    const startedAt = Date.now();
    try {
      await other.query("begin");
      await other.query("select 1 from coaching_relationships where id = $1 for update", [
        relationship.other,
      ]);
      const [client, coach, sleeper] = await Promise.all([
        refusal(asClient("otherClient", note("client"))),
        refusal(asCoach(note("coach"))),
        refusal(asClient("client", writeThenSleep)),
      ]);
      const busy = { code: "WRITE_BUSY", status: "SERVICE_UNAVAILABLE" };
      expect([client, coach, sleeper]).toMatchObject([busy, busy, busy]);
      // Two of them wait for one row. When the first gives up, the second starts its
      // wait again, and the limit of the statement ends it.
      const queue = [client!.waited, coach!.waited].sort((a, b) => a - b);
      expect(queue[0]).toBeGreaterThan(4_500);
      expect(queue[0]).toBeLessThan(6_500);
      for (const waited of [queue[1], sleeper!.waited]) {
        expect(waited).toBeGreaterThan(4_500);
        expect(waited).toBeLessThan(9_500);
      }
    } finally {
      other.release(true);
    }
    expect(ran).toEqual([]);
    expect(await labelOf()).toBe(label);
    // The limits end with the transaction.
    const { rows } = await pool.query("show lock_timeout");
    expect(rows).toEqual([{ lock_timeout: "0" }]);
  }, 30_000);

  describe("on the client's side", () => {
    const writeOwn = <A>(
      name: Person | "unknown",
      run: (athlete: LockedAthlete) => Effect.Effect<A, DatabaseError, Tx> & NoSubject<A>
    ) =>
      runtime.runPromise(
        Effect.flatMap(Db, (db) =>
          db.transaction(
            writeAsClient(signedInAs(name === "unknown" ? world.unknown : person[name]), run)
          )
        )
      );
    const rows = Object.entries(RELATIONSHIPS) as [RelationshipName, Relationship][];
    const everyone = [...(Object.keys(person) as Person[]), "unknown" as const];
    const membershipOf = (name: Person | "unknown") => {
      const active = rows.find(([, row]) => row.client === name && row.status === "Active");
      return active
        ? {
            athleteId: person[name as Person],
            relationshipId: relationship[active[0]],
            coachId: person[active[1].coach],
            since: START_DATE,
            timeZone: timeZoneOf(name as Person),
            checkinWeekday: checkinWeekday(active[0]),
          }
        : null;
    };
    const lockedIds = async (run: (locked: string[]) => void) => {
      const { rows: free } = await pool.query<{ id: string }>(
        "select id from coaching_relationships where id = any($1) for update skip locked",
        [Object.values(relationship)]
      );
      const ids = free.map(({ id }) => id);
      run(rows.map(([name]) => name).filter((name) => !ids.includes(relationship[name])));
    };

    it("finds the Active relationship of a client and of nobody else", async () => {
      expect(everyone.filter(membershipOf)).toEqual(["client", "sibling", "otherClient"]);
      for (const name of everyone) {
        const id = name === "unknown" ? world.unknown : person[name];
        const own = await findMembership(db, signedInAs(id));
        expect(own && { ...own }, name).toEqual(membershipOf(name));
        const locked = await writeOwn(name, ({ athleteId, membership }) =>
          Effect.succeed({ athleteId, own: membership && { ...membership } })
        );
        expect(locked, name).toEqual({ athleteId: id, own: membershipOf(name) });
      }
    });

    it("cannot be pointed at another relationship after the check", async () => {
      let locked: LockedAthlete | undefined;
      await writeOwn("client", (athlete) => Effect.sync(() => void (locked = athlete)));
      const own = await findMembership(db, signedInAs(person.client));
      const other = { athleteId: person.otherClient, relationshipId: relationship.other };
      for (const checked of [own!, locked!, locked!.membership!]) {
        expect(() => Object.assign(checked, other)).toThrow(TypeError);
      }
    });

    it.each([
      ["client", ["ended", "invited", "active"]],
      ["formerClient", ["former"]],
      ["solo", []],
    ] as const)("locks every relationship of %s, and no other", async (name, expected) => {
      let seen: string[] = [];
      await writeOwn(name, () =>
        Effect.promise(() => lockedIds((locked) => void (seen = locked)))
      );
      expect(seen).toEqual(expected);
      await lockedIds((locked) => expect(locked).toEqual([]));
    });

    it("sees no relationship after it waited for its end", async () => {
      const client = await pool.connect();
      try {
        const { rows } = await client.query("select pg_backend_pid() as pid");
        await client.query("begin");
        await client.query(
          "update coaching_relationships set status = 'Ended', ended_at = now() where id = $1",
          [relationship.active]
        );
        const answer = writeOwn("client", ({ membership }) =>
          Effect.succeed(membership ? "coached" : "alone")
        );
        await untilBlockedBy(pool, rows[0].pid);
        await client.query("commit");
        expect(await answer).toBe("alone");
      } finally {
        client.release(true);
      }
    });

    const accept = (name: Person, invite: RelationshipName) =>
      appRouter
        .createCaller(createTestContext({ db, userId: person[name] }))
        .coaching.invite.accept({
          token: world.token(invite),
          consentVersion: CONSENT_VERSION,
          startDate: START_DATE,
          checkinWeekday: checkinWeekday(invite),
          locale: "pt-PT",
          timeZone: "Europe/Lisbon",
        });

    it.each([
      [
        "an end",
        "client",
        () => db.update(coachingRelationships).set(end).where(isActive).then(() => {}),
      ],
      // They have no coach during the write, so the row it waits for is not Active.
      [
        "an accept",
        "returningClient",
        () => accept("returningClient", "returning").then(() => {}),
      ],
    ] as const)("makes %s wait until the write is committed", async (_, name, change) => {
      const seen: string[] = [];
      let changed: Promise<unknown> | undefined;
      await writeOwn(name, () =>
        Effect.gen(function* () {
          const tx = yield* Tx;
          const { rows } = yield* tx.run((q) =>
            q.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`)
          );
          changed = change().then(() => seen.push("changed"));
          yield* Effect.promise(() => untilBlockedBy(pool, rows[0].pid));
          seen.push("written");
        })
      );
      await changed;
      expect(seen).toEqual(["written", "changed"]);
    });
  });
});
