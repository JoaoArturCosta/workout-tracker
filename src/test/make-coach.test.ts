import { afterEach, describe, expect, it, vi } from "vitest";

import { makeCoach } from "../../scripts/make-coach";

const args = ["--email", "ana@people.invalid", "--name", "Ana"];
// `.invalid` never resolves, so a run that gets past the checks ends in a
// connection error and not in one of these refusals.
const remote = "postgresql://postgres.project:hunter2@db.invalid:6543/postgres";

const run = async (url: string | undefined, argv: string[]) => {
  const lines: string[] = [];
  const code = await makeCoach(argv, url, (line) => lines.push(line));
  return { code, text: lines.join("\n") };
};

describe("make-coach before it connects", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("needs its own variable and never falls back", async () => {
    vi.stubEnv("DATABASE_URL", remote);
    const { code, text } = await run(undefined, args);
    expect(code).toBe(1);
    expect(text).toBe("Refused: set MAKE_COACH_DATABASE_URL.");
  });

  it("shows where it goes, without the password, and refuses another machine", async () => {
    const { code, text } = await run(remote, args);
    expect(code).toBe(1);
    expect(text).toBe(
      [
        "Host: db.invalid",
        "Port: 6543",
        "User: postgres.project",
        "Database: postgres",
        "Refused: this is not a local database. If it is the right one, add --confirm postgres.project@db.invalid:6543/postgres",
      ].join("\n")
    );
  });

  it.each([
    "db.invalid",
    "postgres@db.invalid",
    "postgres.project@db.invalid",
    "postgres.project@other.invalid:6543/postgres",
    "postgres.project@DB.invalid:6543/postgres",
    "postgres.project@db.invalid:5432/postgres",
    "postgres.project@db.invalid:6543/other",
    "",
  ])("refuses the confirmation %j", async (confirm) => {
    const { code, text } = await run(remote, [...args, "--confirm", confirm]);
    expect(code).toBe(1);
    expect(text).toContain("Refused: this is not a local database");
  });

  it("goes on when user, host, port and database are confirmed", async () => {
    const { code, text } = await run(remote, [
      ...args,
      "--confirm",
      "postgres.project@db.invalid:6543/postgres",
    ]);
    expect(code).toBe(1);
    expect(text).toContain("Failed:");
    expect(text).not.toContain("Refused");
    expect(text).not.toContain("hunter2");
  });

  it("reads the host that pg will use, also from PGHOST", async () => {
    vi.stubEnv("PGHOST", "live.invalid");
    vi.stubEnv("PGUSER", "someone");
    const { code, text } = await run("postgresql:///postgres", args);
    expect(code).toBe(1);
    expect(text).toContain("Host: live.invalid");
    expect(text).toContain("add --confirm someone@live.invalid:5432/postgres");
  });

  it.each([undefined, "", "postgres@127.0.0.1:1/other"])(
    "refuses to write to a local database with the confirmation %j",
    async (confirm) => {
      const { code, text } = await run("postgresql://postgres@127.0.0.1:1/x", [
        ...args,
        ...["--apply", "--user-id", "11111111-1111-4111-8111-111111111111"],
        ...(confirm === undefined ? [] : ["--confirm", confirm]),
      ]);
      expect(code).toBe(1);
      expect(text).toContain(
        "Refused: --apply writes to this database. If it is the right one, add --confirm postgres@127.0.0.1:1/x"
      );
    }
  );

  it.each(["-c search_path=other,public", ""])(
    "refuses to run with PGOPTIONS=%j",
    async (options) => {
      vi.stubEnv("PGOPTIONS", options);
      const { code, text } = await run("postgresql://postgres@127.0.0.1:1/x", args);
      expect(code).toBe(1);
      expect(text).toBe("Refused: unset PGOPTIONS. It can point at other tables.");
    }
  );

  it.each([
    "host=live.invalid",
    "port=6543",
    "user=other",
    "sslmode=require&host=live.invalid",
    "options=-csearch_path%3Dother",
    "uselibpqcompat=true",
  ])("refuses an address with ?%s", async (query) => {
    const { code, text } = await run(`postgresql://postgres@127.0.0.1:1/x?${query}`, args);
    expect(code).toBe(1);
    expect(text).toBe("Refused: the address may have no parameter other than sslmode.");
  });

  it.each(["not an address", "https://db.invalid/x", "/tmp x", "postgresql://a@/x"])(
    "refuses %j as an address",
    async (url) => {
      const { code, text } = await run(url, args);
      expect(code).toBe(1);
      expect(text).toBe("Refused: MAKE_COACH_DATABASE_URL is not a Postgres address.");
    }
  );

  it.each([
    [[]],
    [["--email", "ana@people.invalid"]],
    [["--name", "Ana"]],
    [["--email", "ana@people.invalid", "--name", "  "]],
    [["--email", "ana@people.invalid", "--name", "x".repeat(81)]],
    [[...args, "--aply"]],
    [[...args, "extra"]],
  ])("refuses the arguments %j", async (argv) => {
    const { code, text } = await run("postgresql://postgres@127.0.0.1:1/x", argv);
    expect(code).toBe(1);
    expect(text).toContain("Usage:");
  });

  it("applies only to an account that a dry run showed", async () => {
    const { code, text } = await run("postgresql://postgres@127.0.0.1:1/x", [
      ...args,
      "--apply",
    ]);
    expect(code).toBe(1);
    expect(text).toContain("Refused: --apply needs --user-id. Run without --apply to see it.");
  });
});
