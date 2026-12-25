import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { compare, snapshot } from "@/server/account/testing/rows";
import { createWorld, type World } from "@/server/coaching/testing/world";
import { clearGoogleTokens } from "../../scripts/clear-google-tokens";
import { ownDatabase } from "./scratch-database";

const NO_CHANGE = { removed: [], added: [], changed: [] };

describe.skipIf(!process.env.TEST_DATABASE_URL)("clear-google-tokens", () => {
  const database = `clear_tokens_${process.pid}`;
  let own: Awaited<ReturnType<typeof ownDatabase>>;
  let world: World;
  let address: string;
  let target: string;

  beforeAll(async () => {
    own = await ownDatabase(database);
    world = createWorld(own.db, "c7000000");
    const url = new URL(process.env.TEST_DATABASE_URL!);
    url.pathname = database;
    address = url.href;
    target = `${url.username}@${url.host}/${database}`;
  }, 60_000);
  beforeEach(async () => {
    await world.seed();
    await own.pool.query("delete from accounts");
    // One with every token, one with a single token, and one that is clear already.
    const insert = `insert into accounts (user_id, type, provider, provider_account_id,
      access_token, id_token, refresh_token, expires_at, token_type, scope)
      values ($1, 'oidc', 'google', $2, $3, $4, $5, 1766000000, 'bearer', 'openid')`;
    const { coachOther, coachEnded, otherClient } = world.person;
    await own.pool.query(insert, [coachOther, "1", "secret-a", "secret-b", "secret-c"]);
    await own.pool.query(insert, [otherClient, "2", null, null, "secret-d"]);
    await own.pool.query(insert, [coachEnded, "3", null, null, null]);
  }, 60_000);
  afterAll(async () => {
    await own?.remove();
  });

  const run = async (...argv: string[]) => {
    const lines: string[] = [];
    const code = await clearGoogleTokens(argv, address, (line) => lines.push(line));
    return { code, text: lines.join("\n") };
  };

  it("counts the sign-ins that hold a token, and writes nothing", async () => {
    const before = await snapshot(own.pool);
    const { code, text } = await run();
    expect(text).toContain(
      [
        "Sign-ins: 3",
        "With a stored token: 2",
        `Nothing written. To clear them, add --apply --confirm ${target}`,
      ].join("\n")
    );
    expect(text).not.toContain("secret");
    expect(code).toBe(0);
    expect(compare(before, await snapshot(own.pool))).toEqual(NO_CHANGE);
  });

  it("clears the three tokens and nothing else, and a second run finds none", async () => {
    const rows = async () =>
      (await own.pool.query("select * from accounts order by provider_account_id")).rows;
    const before = await snapshot(own.pool);
    const accounts = await rows();

    const first = await run("--apply", "--confirm", target);
    expect(first.text).toContain("Done. Cleared 2.");
    expect(first.code).toBe(0);
    expect(await rows()).toEqual(
      accounts.map((row) => ({
        ...row,
        access_token: null,
        id_token: null,
        refresh_token: null,
      }))
    );
    const { removed, added } = compare(before, await snapshot(own.pool));
    expect({ removed, added }).toEqual({ removed: [], added: [] });

    const second = await run("--apply", "--confirm", target);
    expect(second.text).toContain("With a stored token: 0");
    expect(second.text).toContain("Done. Cleared 0.");
  });
});
