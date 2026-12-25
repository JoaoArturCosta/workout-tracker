import { afterEach, describe, expect, it, vi } from "vitest";

import { clearGoogleTokens } from "../../scripts/clear-google-tokens";

// `read-target.ts` checks the address, and make-coach.test.ts tries its cases. These are
// the checks this script makes itself. `.invalid` never resolves, so a run that gets past
// them ends in a connection error and not in a refusal.
const remote = "postgresql://postgres.project:hunter2@db.invalid:6543/postgres";
const local = "postgresql://postgres@127.0.0.1:1/x";

const run = async (url: string | undefined, argv: string[]) => {
  const lines: string[] = [];
  const code = await clearGoogleTokens(argv, url, (line) => lines.push(line));
  return { code, text: lines.join("\n") };
};

describe("clear-google-tokens before it connects", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("needs its own variable and never falls back", async () => {
    vi.stubEnv("DATABASE_URL", remote);
    vi.stubEnv("REMOVE_COACH_DATABASE_URL", remote);
    expect(await run(undefined, [])).toEqual({
      code: 1,
      text: "Refused: set CLEAR_TOKENS_DATABASE_URL.",
    });
  });

  it.each([[[]], [["--apply"]], [["--confirm", "postgres@db.invalid"]]])(
    "shows where it goes, without the password, and refuses another machine: %j",
    async (argv) => {
      const { code, text } = await run(remote, argv);
      expect(code).toBe(1);
      expect(text).toContain("Host: db.invalid\nPort: 6543");
      expect(text).toContain("Refused: ");
      expect(text).toContain("add --confirm postgres.project@db.invalid:6543/postgres");
      expect(text).not.toContain("hunter2");
    }
  );

  it("goes on when user, host, port and database are confirmed", async () => {
    const { code, text } = await run(remote, [
      ...["--confirm", "postgres.project@db.invalid:6543/postgres"],
    ]);
    expect(code).toBe(1);
    expect(text).toContain("Failed:");
    expect(text).not.toMatch(/Refused|hunter2/);
  });

  it.each([[[]], [["--confirm", "postgres@127.0.0.1:1/other"]]])(
    "refuses to write to a local database with %j",
    async (confirm) => {
      const { code, text } = await run(local, ["--apply", ...confirm]);
      expect(code).toBe(1);
      expect(text).toContain(
        "Refused: --apply writes to this database. If it is the right one, add --confirm postgres@127.0.0.1:1/x"
      );
    }
  );

  it.each([[["--aply"]], [["extra"]]])("refuses the arguments %j", async (argv) => {
    const { code, text } = await run(local, argv);
    expect(code).toBe(1);
    expect(text).toContain("Usage:");
  });
});
