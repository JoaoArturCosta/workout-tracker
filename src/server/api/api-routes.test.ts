import { readdirSync } from "node:fs";
import path from "node:path";

import { expect, it } from "vitest";

// The access matrix calls tRPC and nothing else, so nobody tests who may use a
// new file here. Add it with the reason why it cannot give out someone's data.
const REASONS: Record<string, string> = {
  "auth/$.ts": "Auth.js: signs in and out, and answers about the own session",
  "push/ack.ts": "takes the receipt of a push and answers nothing",
  "rest-alerts/dispatch.ts": "takes QStash calls with a valid signature only",
  "trpc/$.ts": "tRPC: the access matrix covers every procedure",
};

it("has no API route that nobody thought about", () => {
  const root = path.resolve("src/routes/api");
  const files = readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(root, path.join(entry.parentPath, entry.name)));
  expect(files.sort()).toEqual(Object.keys(REASONS).sort());
});
