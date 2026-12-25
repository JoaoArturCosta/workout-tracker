import type { AnyProcedure, inferProcedureInput } from "@trpc/server";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { is, sql } from "drizzle-orm";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";
import { z } from "zod";

import type { Database } from "@/lib/db";
import { addDays, weekStartOf } from "@/lib/coaching/weeks";
import * as schema from "@/lib/db/schema";
import { appRouter, type AppRouter } from "@/server/api/root";
import { createTestContext, createUnauthenticatedTestContext } from "@/test/server-context";
import { TEMPLATE_UPDATED_AT, type AthleteIds } from "./athlete-rows";
import {
  checkinWeekday,
  COACHES,
  currentWeek,
  RELATIONSHIPS,
  START_DATE,
  type OwnedMarker,
  type Person,
  type Relationship,
  type RelationshipName,
  type World,
} from "./world";

// Calls every procedure as every caller with every object id, and decides by
// itself what may happen. A row of the matrix only says how to build the input,
// so a row cannot leave out a caller, an id or an assertion.

type PathsOf<R> = {
  [K in keyof R & string]: R[K] extends AnyProcedure ? K : `${K}.${PathsOf<R[K]>}`;
}[keyof R & string];
type At<R, P> = P extends `${infer Head}.${infer Rest}`
  ? Head extends keyof R
    ? At<R[Head], Rest>
    : never
  : P extends keyof R
    ? R[P]
    : never;
type Routes = AppRouter["_def"]["record"];
export type ProcedurePath = PathsOf<Routes>;
type InputOf<P> = At<Routes, P> extends infer T extends AnyProcedure
  ? inferProcedureInput<T>
  : never;

/**
 * An input with every field, at every depth. If a line of the matrix could leave
 * one out, nobody would test what it does.
 */
export type Full<T> = T extends readonly (infer One)[]
  ? Full<One>[]
  : T extends object
    ? { [K in keyof T]-?: Full<Exclude<T[K], undefined>> }
    : T;
type FullInputOf<P> = [InputOf<P>] extends [void | undefined]
  ? InputOf<P>
  : Full<Exclude<InputOf<P>, void | undefined>>;

/** The object ids a request can name. The harness chooses their values. */
export interface Ids extends AthleteIds {
  clientId: string;
  relationshipId: string;
  /** What the person who opens the link sees. */
  invite: { token: string; startDate: string; checkinWeekday: number };
  /**
   * A date in the week before the start, the last one the coach may not read, the
   * first one they may, one in the week after, which is compared with the first, and
   * today, which is in the week that the coach has not published anything about.
   */
  date: string;
  /** The first day of the current Coaching week of the client that is named. */
  weekStart: string;
  /** The version of the template that is named, so a change of it is not refused as old. */
  updatedAt: string;
  /** The first day of the last whole Coaching week of the client that is named. */
  reviewWeek: string;
  /** The first day of the week of their start, which is marked as reviewed. */
  startWeek: string;
  /** What their own coach sees of `reviewWeek` now, whoever asks. */
  version: string;
  /** The date now. Every caller can log it. */
  today: string;
  /** The first day of the caller's last whole Coaching week. */
  lastWeek: string;
}
/** One input builder for each procedure. Leaving one out does not compile. */
export type Matrix = {
  [P in ProcedurePath]: (
    ids: Ids
  ) => P extends `coach.${string}` | `checkin.${string}` ? FullInputOf<P> : InputOf<P>;
};

export type Caller = Person | "signedOut";
const relationships = Object.entries(RELATIONSHIPS) as [RelationshipName, Relationship][];

/** Whose ids a call names. `unknown` is an id that no row has. */
export interface Target {
  client?: Person | "unknown";
  relationship?: RelationshipName | "unknown";
  athlete?: Person | "unknown";
  invite?: RelationshipName | "unknown";
  date?: string;
  template?: TemplateKind;
  /** What the input leaves empty, of the fields that may be. */
  empty?: EmptyField[];
}
/** A field that a schema lets be null or absent, by its path in the input. */
export interface EmptyField {
  field: string;
  as: "null" | "absent";
}
/** Who wrote the template that a call names. */
const TEMPLATES = {
  own: "templateId",
  coached: "coachedTemplateId",
  former: "formerTemplateId",
} as const satisfies Record<string, keyof AthleteIds>;
type TemplateKind = keyof typeof TEMPLATES;
export interface Call {
  path: ProcedurePath;
  caller: Caller;
  target: Target;
}
export interface Answer {
  status: number;
  body: string;
  /** The refusal's own code, or tRPC's if it has none. */
  code: string | null;
}

const isCoach = (caller: Caller) => (COACHES as readonly string[]).includes(caller);
const isActivePair = (coach: Caller, client: Caller | "unknown") =>
  relationships.some(
    ([, row]) => row.status === "Active" && row.coach === coach && row.client === client
  );
/** The relationship this person is the Active client of. */
const activeOf = (client: Target["client"] | Caller) =>
  relationships.find(([, row]) => row.status === "Active" && row.client === client)?.[0];
/**
 * The routers where people work on their own data and no relationship opens
 * anything. Every other router counts as coaching, so a new one gets the strict
 * rules until someone adds it here.
 */
const ATHLETE_ROUTERS: readonly string[] = [
  "exercise",
  "template",
  "session",
  "progress",
  "device",
  "preferences",
] satisfies (keyof Routes)[];
const isAsCoach = (path: string) => path.startsWith("coach.");
export const isCoaching = (path: string) => !ATHLETE_ROUTERS.includes(path.split(".")[0]);
/** What a client, or someone who may become one, asks of the coaching routers. */
export const isAsClient = (path: string) => isCoaching(path) && !isAsCoach(path);
/** They need no account. */
export const PUBLIC: readonly ProcedurePath[] = [
  "exercise.getAll",
  "coaching.invite.read",
];

/**
 * The one table with health data or private notes that each of these changes. No
 * other request may change these tables. The matrix does not look for a value that
 * was derived from them, such as a length, so each of these answers `OkOutput`.
 */
export const WRITES: Partial<Record<ProcedurePath, string>> = {
  "coaching.profile.updateIntake": "client_profiles",
  "coach.clients.updateNotes": "coach_notes",
  "coach.clients.setTargets": "daily_targets",
  "checkin.saveDay": "daily_checkins",
  "checkin.saveWeek": "weekly_checkins",
  "coach.reviews.saveDraft": "weekly_reviews",
  "coach.reviews.mark": "weekly_reviews",
  "coach.reviews.reopen": "weekly_reviews",
};

/**
 * The other mutations of the coaching routers, and why none of them needs a line in
 * `WRITES`. `coach-outputs.test.ts` fails for a mutation that is in neither. An
 * answer of these is only checked for whole values and by the tests its reason names.
 */
export const NOT_IN_WRITES: Partial<Record<ProcedurePath, string>> = {
  "account.delete": "Removes every row of the caller. `delete.integration.test.ts` compares all.",
  "coach.clients.end": "Ends the relationship, and answers `OkOutput`.",
  "coach.invites.create": "Adds a row without a client. The answer is the link.",
  "coach.invites.update": "Changes the invite. The answer is the coach's own row.",
  "coach.invites.renew": "Changes the link, which is the answer.",
  "coach.invites.cancel": "Closes the invite, and answers `OkOutput`.",
  "coach.invites.reinvite": "Opens the row again. The answer is the link.",
  "coach.programme.create": "Adds a template of the client. The answer is its id.",
  "coach.programme.update": "Changes a Coached template. The answer is its id.",
  "coach.programme.archive": "Archives a Coached template. The answer is its id.",
  "coach.programme.restore": "Restores a Coached template. The answer is its id.",
  "coaching.invite.read": "Reads. The disturbance test compares its answers.",
  "coaching.invite.accept": "Changes the relationship. The answer is the coach's name.",
  "coaching.end": "Ends the relationship, and answers `OkOutput`.",
};

/** Why this person cannot accept this link, or null. */
export function inviteProblem(invite: RelationshipName, caller: Person): string | null {
  const { coach, client }: Relationship = RELATIONSHIPS[invite];
  if (coach === caller) return "OWN_INVITE";
  if (client && client !== caller) return "INVITE_FOR_ANOTHER_ACCOUNT";
  const own = relationships.filter(([, row]) => row.client === caller);
  if (own.some(([, { status }]) => status === "Active")) return "HAS_COACH";
  if (!client && own.some(([, row]) => row.coach === coach)) return "FORMER_CLIENT";
  return null;
}

/** What a coach published stays with the person it was written for, after the end too. */
export const FEEDBACK: ProcedurePath = "checkin.reviews";
/**
 * Someone without a coach logs their own day, reads the weight they logged last, and
 * reads the feedback that they were given.
 */
const CHECKIN_WITHOUT_COACH: readonly ProcedurePath[] = [
  "checkin.saveDay",
  "checkin.latestWeight",
  FEEDBACK,
];
/**
 * What a client asks that needs an Active relationship. A new procedure of `checkin`
 * does, until someone adds it above.
 */
const needsCoach = (path: ProcedurePath) =>
  path === "coaching.profile.updateIntake" ||
  (path.startsWith("checkin.") && !CHECKIN_WITHOUT_COACH.includes(path));

/** The one refusal this call must get, or null if the caller has access. */
export function requiredRefusal({ path, caller, target }: Call): string | null {
  if (caller === "signedOut" && !PUBLIC.includes(path)) return "UNAUTHORIZED";
  if (target.invite === "unknown") return "INVITE_NOT_VALID";
  if (caller === "signedOut") return null;
  if (path === "account.delete") {
    const hasClients = relationships.some(([, row]) => row.coach === caller && row.client);
    return hasClients ? "COACH_HAS_CLIENTS" : null;
  }
  const asCoach = isAsCoach(path);
  if (asCoach && !isCoach(caller)) return "NOT_A_COACH";
  if (target.client && !isActivePair(caller, target.client)) return "CLIENT_NOT_FOUND";
  if (target.relationship) {
    const row: Relationship | null =
      target.relationship === "unknown" ? null : RELATIONSHIPS[target.relationship];
    const mine = asCoach
      ? row?.coach === caller
      : row?.client === caller && row.status === "Active";
    if (!mine) return "RELATIONSHIP_NOT_FOUND";
  }
  if (needsCoach(path) && !activeOf(caller)) return "RELATIONSHIP_NOT_FOUND";
  if (path.startsWith("coach.programme.") && target.athlete) {
    // The client is the caller's own by now, and the template or exercise may not be.
    const { athlete, client } = target;
    if (!target.template) {
      // Without its exercises, the input names nothing of anyone.
      if (target.empty?.some(({ field }) => field === "data.exercises")) return null;
      return athlete === client || athlete === caller ? null : "EXERCISE_NOT_AVAILABLE";
    }
    if (athlete !== client) return "TEMPLATE_NOT_FOUND";
    return path.endsWith(".get") || target.template === "coached"
      ? null
      : "TEMPLATE_NOT_COACHED";
  }
  const editsTemplate = /^template\.(update|archive|restore)$/.test(path);
  if (editsTemplate && target.template === "coached" && target.athlete === caller) {
    if (activeOf(caller)) return "TEMPLATE_COACHED";
  }
  // Reading a link names the problem in its answer. Accepting it is refused.
  if (target.invite && path === "coaching.invite.accept") {
    return inviteProblem(target.invite, caller);
  }
  return null;
}

/** Whether these are the two people of this relationship, and it is Active. */
function isBetween(name: RelationshipName, { path, caller, target }: Call) {
  const { status, coach, client }: Relationship = RELATIONSHIPS[name];
  if (status !== "Active") return false;
  return isAsCoach(path)
    ? coach === caller && (target.client ?? client) === client
    : isAsClient(path) && client === caller;
}

/** Whether this caller may have this value in the answer to this call. */
function mayReceive(marker: OwnedMarker, one: Call) {
  const { path, caller, target } = one;
  const { owner, visibility, about } = marker;
  // The one answer that no Active relationship opens. Of all that belongs to a
  // relationship, it may hold only what was published to the caller.
  if (path === FEEDBACK && marker.of) return !!marker.published && owner === caller;
  if (visibility === "secret") return false;
  // Its owner has no right to it either once that relationship has ended.
  if (marker.of) {
    return isBetween(marker.of, one) && (visibility === "shared" || owner === caller);
  }
  // A coach's answer names no account but the client's, so not the coach's own either:
  // in a list, that is how the owner of an exercise would show.
  if (about === "accountId" && isAsCoach(path)) {
    return isActivePair(caller, owner) && (target.client ?? owner) === owner;
  }
  if (owner === caller) return true;
  if (!isCoaching(path)) {
    // Signed out, `exercise.getAll` answers from the shared library only.
    if (caller === "signedOut") return false;
    // Signed in, it answers with everyone's custom exercises and the account id
    // of their owner. Phase 6 decides who may read them.
    if (PUBLIC.includes(path)) return visibility === "library" || about === "accountId";
    // Someone's templates may name an exercise of the coach they have.
    return (
      visibility === "library" &&
      path.startsWith("template.") &&
      isActivePair(owner, caller)
    );
  }
  if (visibility === "shared" || visibility === "library") {
    return (
      isAsCoach(path) &&
      isActivePair(caller, owner) &&
      (target.client ?? owner) === owner
    );
  }
  if (isAsClient(path)) {
    if (about === "coachName") {
      if (path === FEEDBACK) {
        return relationships.some(([, row]) => row.coach === owner && row.client === caller);
      }
      const invite = target.invite;
      return invite && invite !== "unknown"
        ? RELATIONSHIPS[invite].coach === owner
        : isActivePair(owner, caller);
    }
    if (about && about !== "accountId") {
      const row: Relationship = RELATIONSHIPS[about];
      return row.status === "Active" && row.client === caller;
    }
  }
  return false;
}

/** A kind this does not know is an error, so that no field goes unseen. */
const LEAVES = [z.ZodString, z.ZodNumber, z.ZodBoolean, z.ZodEnum, z.ZodLiteral];
const emptyFields = (schema: z.ZodTypeAny, field = ""): EmptyField[] => {
  const within = (name: string) => (field ? `${field}.${name}` : name);
  if (schema instanceof z.ZodObject) {
    return Object.entries(schema.shape as z.ZodRawShape).flatMap(([name, value]) =>
      emptyFields(value, within(name))
    );
  }
  if (schema instanceof z.ZodArray) return emptyFields(schema.element, within("0"));
  if (schema instanceof z.ZodEffects) return emptyFields(schema.innerType(), field);
  if (schema instanceof z.ZodNullable) {
    return [{ field, as: "null" }, ...emptyFields(schema.unwrap(), field)];
  }
  if (schema instanceof z.ZodOptional) {
    return [{ field, as: "absent" }, ...emptyFields(schema.unwrap(), field)];
  }
  if (schema instanceof z.ZodDefault) {
    return [{ field, as: "absent" }, ...emptyFields(schema.removeDefault(), field)];
  }
  if (LEAVES.some((kind) => schema instanceof kind)) return [];
  throw new Error(`Say which fields of a ${schema._def.typeName} may be empty, for ${field}`);
};
/** Where a field is, or null if something around it was left out. */
const locate = (input: unknown, field: string) => {
  const names = field.split(".");
  const last = names.pop()!;
  const parent = names.reduce<unknown>(
    (value, name) => (value as Record<string, unknown> | null | undefined)?.[name],
    input
  );
  return parent ? { parent: parent as Record<string, unknown>, last } : null;
};
const leaveEmpty = (input: unknown, fields: EmptyField[] = []): unknown => {
  const copy = structuredClone(input);
  for (const { field, as } of fields) {
    const at = locate(copy, field);
    if (at) at.parent[at.last] = as === "null" ? null : undefined;
  }
  return copy;
};
/** Empty in every line, because the other fields of the line leave no choice. */
const EMPTY_BY_RULE = [
  // A set of repetitions has no seconds.
  "data.exercises.0.targetSeconds",
];

export const tables = Object.values(schema).filter((value) => is(value, PgTable));

/** Every table that leads to `users` or `coaching_relationships`. */
export const personalTables = () => {
  const found = new Set(["users", "coaching_relationships"]);
  for (let size = 0; size !== found.size; ) {
    size = found.size;
    for (const table of tables) {
      const { name, foreignKeys } = getTableConfig(table);
      const parents = foreignKeys.map(
        (key) => getTableConfig(key.reference().foreignTable).name
      );
      if (parents.some((parent) => found.has(parent))) found.add(name);
    }
  }
  return [...found];
};

const UUID = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi;
const DATE = /\d{4}-\d{2}-\d{2}(?!\d|-)/g;
const PROBE_DATE = "1999-12-31";
const NO_VERSION = "none";
/** The harness has one date for each of these, so they add no target. */
const FIXED_DATES = ["weekStart", "today", "lastWeek", "reviewWeek", "startWeek"];
const DATE_IDS = ["date", ...FIXED_DATES];
// One value for the whole run, also if it passes midnight. Yesterday is still open.
const TODAY = new Date().toISOString().slice(0, 10);
const DATES = [...[-7, -1, 0, 7].map((days) => addDays(START_DATE, days)), TODAY];
const lastWeekOf = (person: Caller | Target["client"]) => {
  const name = activeOf(person);
  return name ? addDays(currentWeek(name), -7) : START_DATE;
};

export interface StoredRow {
  table: string;
  row: Record<string, unknown>;
}

export function createHarness(db: Database, world: World, matrix: Matrix) {
  const { person, relationship, unknown, markers } = world;
  const definitions = appRouter._def.procedures as unknown as Record<
    string,
    { _def: { type: "query" | "mutation"; inputs: z.ZodTypeAny[] } }
  >;
  const isMutation = (path: ProcedurePath) => definitions[path]._def.type === "mutation";

  const inviteFor = (invite: Target["invite"]): Ids["invite"] => ({
    token: invite && invite !== "unknown" ? world.token(invite) : "x".repeat(43),
    startDate: START_DATE,
    checkinWeekday: invite && invite !== "unknown" ? checkinWeekday(invite) : 1,
  });
  /** Asked by their own coach, so that nothing but the access check refuses the others. */
  const versionFor = async (client: Target["client"]) => {
    const name = activeOf(client);
    if (!name) return NO_VERSION;
    const { coach } = RELATIONSHIPS[name];
    const { version } = await appRouter
      .createCaller(createTestContext({ db, userId: person[coach] }))
      .coach.reviews.week({ clientId: person[client as Person], date: lastWeekOf(client) });
    return version;
  };
  const idsFor = (target: Target, caller: Caller, version = NO_VERSION): Ids => {
    const { client, relationship: row, athlete, invite } = target;
    const names: Partial<Ids> =
      athlete && athlete !== "unknown" ? world.athleteIds[athlete] : {};
    return new Proxy(names as Ids, {
      get: (values, key: keyof Ids) => {
        if (key === "invite") return inviteFor(invite);
        if (key === "date") return target.date ?? START_DATE;
        if (key === "updatedAt") return TEMPLATE_UPDATED_AT.toISOString();
        if (key === "today") return TODAY;
        if (key === "lastWeek") return lastWeekOf(caller);
        if (key === "reviewWeek") return lastWeekOf(client);
        if (key === "version") return version;
        if (key === "startWeek") {
          const name = activeOf(client);
          return name ? weekStartOf(START_DATE, checkinWeekday(name)) : START_DATE;
        }
        if (key === "weekStart") {
          const name = activeOf(client);
          return name ? currentWeek(name) : START_DATE;
        }
        if (key === "templateId") {
          return values[TEMPLATES[target.template ?? "own"]] ?? unknown;
        }
        if (key === "clientId") {
          return client && client !== "unknown" ? person[client] : unknown;
        }
        if (key === "relationshipId") {
          return row && row !== "unknown" ? relationship[row] : unknown;
        }
        return values[key] ?? unknown;
      },
    });
  };

  /** Builds an input of values that no row has, and sees which ids it asks for. */
  const probe = (path: ProcedurePath) => {
    const used = new Set<string>();
    const input = matrix[path](
      new Proxy({} as Ids, {
        get: (_, key: string) => {
          used.add(key);
          if (key === "invite") return inviteFor("unknown");
          if (key === "updatedAt") return TEMPLATE_UPDATED_AT.toISOString();
          if (key === "version") return NO_VERSION;
          return DATE_IDS.includes(key) ? PROBE_DATE : unknown;
        },
      })
    );
    return { used, input: JSON.stringify(input) ?? "" };
  };

  const emptyFieldsOf = (path: ProcedurePath) =>
    definitions[path]._def.inputs.flatMap((schema) => emptyFields(schema));

  /**
   * The ways to leave fields of an input empty. A procedure can do something else
   * then, so a coaching one is also called with every field null that may be, and with
   * every field absent. Where a rule between fields refuses that, one field at a time.
   */
  const emptiesOf = (path: ProcedurePath): EmptyField[][] => {
    const input = matrix[path](idsFor({}, "client"));
    const takes = (fields: EmptyField[]) =>
      definitions[path]._def.inputs.every(
        (schema) => schema.safeParse(leaveEmpty(input, fields)).success
      );
    if (!takes([])) throw new Error(`${path} refuses the input that its line builds`);
    const fields = emptyFieldsOf(path);
    return (["null", "absent"] as const).flatMap((as) => {
      const all = fields.filter((one) => one.as === as);
      if (all.length === 0) return [];
      return takes(all) ? [all] : all.map((one) => [one]).filter(takes);
    });
  };

  /**
   * What a line of the matrix wrote itself where the harness must choose: any id, any
   * date of a coaching query, and any field left empty.
   */
  const hardCoded = (path: ProcedurePath) => {
    const { input } = probe(path);
    const found = (input.match(UUID) ?? []).filter((id) => id !== unknown);
    if (isCoaching(path)) {
      if (!isMutation(path)) {
        found.push(...(input.match(DATE) ?? []).filter((date) => date !== PROBE_DATE));
      }
      const built = matrix[path](idsFor({}, "client"));
      const empty = emptyFieldsOf(path).filter(({ field }) => {
        const at = locate(built, field);
        return !EMPTY_BY_RULE.includes(field) && (!at || at.parent[at.last] == null);
      });
      found.push(...new Set(empty.map(({ field }) => `no ${field}`)));
    }
    return found;
  };

  /** What a builder asks for decides which targets it is called with. */
  const targetsOf = (path: ProcedurePath): Target[] => {
    const { used } = probe(path);
    const people = [...(Object.keys(person) as Person[]), "unknown" as const];
    let targets: Target[] = [{}];
    const vary = (more: Target[]) => {
      targets = targets.flatMap((target) => more.map((one) => ({ ...target, ...one })));
    };
    for (const key of [...FIXED_DATES, "version"]) used.delete(key);
    if (used.delete("clientId")) vary(people.map((client) => ({ client })));
    if (used.delete("relationshipId")) {
      vary(
        [...relationships.map(([name]) => name), "unknown" as const].map((relationship) => ({
          relationship,
        }))
      );
    }
    if (used.delete("invite")) {
      const open = relationships.filter(([, { status }]) => status === "Invited");
      vary([...open.map(([name]) => name), "unknown" as const].map((invite) => ({ invite })));
    }
    if (used.delete("date")) vary(DATES.map((date) => ({ date })));
    if (used.has("templateId")) {
      vary((Object.keys(TEMPLATES) as TemplateKind[]).map((template) => ({ template })));
    }
    if (used.size > 0) vary(people.map((athlete) => ({ athlete })));
    if (isCoaching(path)) vary([{}, ...emptiesOf(path).map((empty) => ({ empty }))]);
    return targets;
  };

  const call = async ({ path, caller, target }: Call): Promise<Answer> => {
    const version = probe(path).used.has("version") ? await versionFor(target.client) : undefined;
    const input = JSON.stringify(
      leaveEmpty(matrix[path](idsFor(target, caller, version)), target.empty)
    );
    const url = `http://localhost/api/trpc/${path}`;
    const response = await fetchRequestHandler({
      endpoint: "/api/trpc",
      router: appRouter,
      req: isMutation(path)
        ? new Request(url, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: input,
          })
        : new Request(input ? `${url}?input=${encodeURIComponent(input)}` : url),
      createContext: () =>
        caller === "signedOut"
          ? createUnauthenticatedTestContext(db)
          : createTestContext({ db, userId: person[caller] }),
    });
    const body = await response.text();
    const data = JSON.parse(body).error?.data;
    return {
      status: response.status,
      body,
      code: data ? (data.domainErrorCode ?? data.code) : null,
    };
  };

  /** Every stored row of this test file, from every table. */
  const storedRows = async () => {
    const selects = tables.map((table) => {
      const { name } = getTableConfig(table);
      return sql`select ${name}::text as "table", to_jsonb(t) as "row"
        from ${sql.identifier(name)} t where t::text like ${`%${world.block}%`}`;
    });
    const { rows } = await db.execute<StoredRow & Record<string, unknown>>(
      sql.join(selects, sql` union all `)
    );
    return rows.map(({ table, row }): StoredRow => ({ table, row }));
  };

  /** The rows, old and new, that differ between two reads. */
  const changedRows = (before: StoredRow[], after: StoredRow[]) => {
    const only = (rows: StoredRow[], others: StoredRow[]) => {
      const known = new Set(others.map((row) => JSON.stringify(row)));
      return rows.filter((row) => !known.has(JSON.stringify(row)));
    };
    return [...only(before, after), ...only(after, before)];
  };

  const forbiddenIn = (text: string, allowed: (marker: OwnedMarker) => boolean) =>
    markers
      .filter((marker) => !allowed(marker))
      .flatMap(({ values }) => values.filter((value) => text.includes(value)));

  /** The markers in an answer that this caller may not have. */
  const leaksIn = (one: Call, { body }: Answer) =>
    forbiddenIn(body, (marker) => mayReceive(marker, one));

  /** Whether this row goes when this person does. Nobody here is anyone's coach then. */
  const isRowOf = (one: Person, row: StoredRow["row"]) => {
    if ([row.user_id, row.id, row.client_id].includes(person[one])) return true;
    const of = relationships.find(([name]) =>
      [row.relationship_id, row.id].includes(relationship[name])
    );
    if (of) return of[1].client === one;
    // The rest leads to them through other rows, and each has a marker.
    const values = markers.filter((marker) =>
      marker.values.some((value) => JSON.stringify(row).includes(value))
    );
    return values.length > 0 && values.every(({ owner }) => owner === one);
  };

  /** Whether an allowed call may have changed this row. */
  const mayChange = (one: Call, { table, row }: StoredRow) => {
    const { caller, target } = one;
    if (caller === "signedOut") return false;
    if (one.path === "account.delete") return isRowOf(caller, row);
    if (one.path in WRITES || Object.values(WRITES).includes(table)) {
      if (WRITES[one.path] !== table) return false;
      // Only the day and the week that the matrix sends.
      if (table === "daily_checkins") {
        return row.user_id === person[caller] && row.local_date === TODAY;
      }
      if (table === "weekly_checkins" && row.week_start !== lastWeekOf(caller)) return false;
      if (table === "weekly_reviews") {
        const week = one.path === "coach.reviews.reopen" ? "startWeek" : "reviewWeek";
        if (row.week_start !== idsFor(target, caller)[week]) return false;
      }
      const of = relationships.find(([name]) => relationship[name] === row.relationship_id);
      return !!of && isBetween(of[0], one);
    }
    const isConsent = table === "coaching_consents";
    // Accepting adds a consent and ending closes it. An invite changes none.
    if (isConsent && one.path.startsWith("coach.invites.")) return false;
    if (table !== "coaching_relationships" && !isConsent) {
      return (
        forbiddenIn(
          JSON.stringify(row),
          (marker) =>
            marker.owner === caller ||
            mayReceive(marker, one) ||
            // An athlete's own save takes any exercise until Phase 6. The answer
            // still may not show it.
            (marker.visibility === "library" && /^template\.(create|update)$/.test(one.path))
        ).length === 0
      );
    }
    const rowId = isConsent ? row.relationship_id : row.id;
    const name = relationships.find(([name]) => relationship[name] === rowId)?.[0];
    if (!name) return row.coach_id === person[caller];
    if (target.relationship) return target.relationship === name;
    if (target.invite) return target.invite === name;
    const { coach, client, status }: Relationship = RELATIONSHIPS[name];
    return status === "Active" && coach === caller && client === target.client;
  };

  return {
    /** Reads first: rows that a write adds could push others out of a short list. */
    paths: (Object.keys(definitions) as ProcedurePath[]).sort(
      (a, b) => Number(isMutation(a)) - Number(isMutation(b))
    ),
    isCoaching,
    isMutation,
    targetsOf,
    hardCoded,
    call,
    storedRows,
    changedRows,
    leaksIn,
    mayChange,
  };
}
