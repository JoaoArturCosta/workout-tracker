import { afterEach, describe, expect, it, vi } from "vitest";

import { removeCoach } from "../../scripts/remove-coach";

// `read-target.ts` checks the address for this script and make-coach.ts, and
// make-coach.test.ts tries its cases. These are the checks this script makes itself.

const args = ["--email", "carla@people.invalid"];
// `.invalid` never resolves, so a run that gets past the checks ends in a
// connection error and not in one of these refusals.
const remote = "postgresql://postgres.project:hunter2@db.invalid:6543/postgres";
const local = "postgresql://postgres@127.0.0.1:1/x";
const write = ["--apply", "--user-id", "11111111-1111-4111-8111-111111111111"];

const run = async (url: string | undefined, argv: string[]) => {
  const lines: string[] = [];
  const code = await removeCoach(argv, url, (line) => lines.push(line));
  return { code, text: lines.join("\n") };
};

describe("remove-coach before it connects", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("needs its own variable and never falls back", async () => {
    vi.stubEnv("DATABASE_URL", remote);
    vi.stubEnv("MAKE_COACH_DATABASE_URL", remote);
    expect(await run(undefined, args)).toEqual({
      code: 1,
      text: "Refused: set REMOVE_COACH_DATABASE_URL.",
    });
  });

  it.each([[args], [[...args, ...write]], [[...args, "--confirm", "postgres@db.invalid"]]])(
    "shows where it goes, without the password, and refuses another machine: %j",
    async (argv) => {
      const { code, text } = await run(remote, argv);
      expect(code).toBe(1);
      expect(text.split("\n").slice(0, 4)).toEqual([
        "Host: db.invalid",
        "Port: 6543",
        "User: postgres.project",
        "Database: postgres",
      ]);
      expect(text).toContain("Refused: ");
      expect(text).toContain("add --confirm postgres.project@db.invalid:6543/postgres");
      expect(text).not.toContain("hunter2");
    }
  );

  it("goes on when user, host, port and database are confirmed", async () => {
    const confirm = ["--confirm", "postgres.project@db.invalid:6543/postgres"];
    const { code, text } = await run(remote, [...args, ...confirm]);
    expect(code).toBe(1);
    expect(text).toContain("Failed:");
    expect(text).not.toMatch(/Refused|hunter2/);
  });

  it.each([[[]], [["--confirm", "postgres@127.0.0.1:1/other"]]])(
    "refuses to write to a local database with %j",
    async (confirm) => {
      const { code, text } = await run(local, [...args, ...write, ...confirm]);
      expect(code).toBe(1);
      expect(text).toContain(
        "Refused: --apply writes to this database. If it is the right one, add --confirm postgres@127.0.0.1:1/x"
      );
    }
  );

  it("applies only to an account that a dry run showed", async () => {
    const { code, text } = await run(local, [...args, "--apply"]);
    expect(code).toBe(1);
    expect(text).toContain("Refused: --apply needs --user-id. Run without --apply to see it.");
  });

  it.each([[[]], [["--email", " "]], [[...args, "--aply"]], [[...args, "extra"]]])(
    "refuses the arguments %j",
    async (argv) => {
      const { code, text } = await run(local, argv);
      expect(code).toBe(1);
      expect(text).toContain("Usage:");
    }
  );
});
