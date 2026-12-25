import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  hashInviteToken,
  INVITE_DAYS,
  isExpired,
  makeInvite,
} from "./invite-token";

const now = new Date("2027-01-04T10:00:00.000Z");

describe("an invite link", () => {
  it("has 32 random bytes that fit in an address", () => {
    const tokens = Array.from({ length: 100 }, () => makeInvite(now).token);
    for (const token of tokens) {
      expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(Buffer.from(token, "base64url")).toHaveLength(32);
    }
    expect(new Set(tokens).size).toBe(100);
  });

  it("is stored as its SHA-256 hash", () => {
    const { token, tokenHash } = makeInvite(now);
    expect(tokenHash).toBe(createHash("sha256").update(token).digest("hex"));
    expect(hashInviteToken(token)).toBe(tokenHash);
  });

  it("has no hash when it is malformed", () => {
    const { token } = makeInvite(now);
    for (const bad of ["", "x", token.slice(1), `${token}x`, `${token}\n`, `+${token.slice(1)}`]) {
      expect(hashInviteToken(bad)).toBeNull();
    }
  });

  it("works for 14 days, up to and not including the last millisecond", () => {
    const { expiresAt } = makeInvite(now);
    expect(INVITE_DAYS).toBe(14);
    expect(expiresAt.toISOString()).toBe("2027-01-18T10:00:00.000Z");
    expect(isExpired(expiresAt, new Date(expiresAt.getTime() - 1))).toBe(false);
    expect(isExpired(expiresAt, expiresAt)).toBe(true);
  });
});
