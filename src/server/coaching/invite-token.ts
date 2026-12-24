import { createHash, randomBytes } from "node:crypto";

// A link holds 256 random bits, so nobody can guess one. Only its hash is
// stored, so a copy of the database holds no link that works.

export const INVITE_DAYS = 14;

/** Null if it cannot be one of our tokens. */
export const hashInviteToken = (token: string) =>
  /^[A-Za-z0-9_-]{43}$/.test(token)
    ? createHash("sha256").update(token).digest("hex")
    : null;

export const makeInvite = (now: Date) => {
  const token = randomBytes(32).toString("base64url");
  return {
    token,
    tokenHash: hashInviteToken(token)!,
    expiresAt: new Date(now.getTime() + INVITE_DAYS * 86_400_000),
  };
};

export const isExpired = (expiresAt: Date, now: Date) => now >= expiresAt;
