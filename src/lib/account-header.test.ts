import { expect, it } from "vitest";

import { sessionFor } from "./account-header";

const session = { user: { id: "ana" } };

it.each([
  ["the same account", "ana", session],
  ["no account named", undefined, session],
  ["another account", "bea", null],
])("answers a request for %s", (_name, accountId, expected) => {
  expect(sessionFor(session, accountId)).toBe(expected);
});

it("stays signed out", () => {
  expect(sessionFor(null, "ana")).toBeNull();
});
