import { z } from "zod";

// What each coaching procedure may answer. A field that is not listed here does not
// leave the server, so list one only after deciding that this reader may have it.

export const OkOutput = z.object({ ok: z.literal(true) });

/** The account is there only while the client is Active. */
export const ListedClientOutput = z.object({
  relationshipId: z.string(),
  clientId: z.string().nullable(),
  status: z.enum(["Invited", "Active", "Ended"]),
  label: z.string(),
  startDate: z.string(),
  checkinWeekday: z.number(),
  inviteExpiresAt: z.date().nullable(),
  name: z.string().nullable(),
  email: z.string().nullable(),
});

export const ClientOutput = z.object({
  name: z.string().nullable(),
  email: z.string().nullable(),
  startDate: z.string(),
  checkinWeekday: z.number(),
});

/** The only answer that holds a link's token. */
export const InviteLinkOutput = z.object({
  relationshipId: z.string(),
  token: z.string(),
  inviteExpiresAt: z.date(),
});

export const StatusOutput = z.object({
  coach: z.object({ displayName: z.string() }).nullable(),
  relationship: z
    .object({
      relationshipId: z.string(),
      coachName: z.string(),
      startDate: z.string(),
      checkinWeekday: z.number(),
    })
    .nullable(),
});

/** Why a person cannot accept a link. */
const InviteProblemOutput = z.enum([
  "OWN_INVITE",
  "INVITE_FOR_ANOTHER_ACCOUNT",
  "HAS_COACH",
  "FORMER_CLIENT",
]);
export type InviteProblem = z.infer<typeof InviteProblemOutput>;

/** Anyone with the link reads this, also signed out. */
export const InviteOutput = z.object({
  coachName: z.string(),
  startDate: z.string(),
  checkinWeekday: z.number(),
  consentVersion: z.string(),
  viewer: z
    .object({
      problem: InviteProblemOutput.nullable(),
      returning: z.boolean(),
    })
    .nullable(),
});

export const AcceptedOutput = z.object({ coachName: z.string() });
