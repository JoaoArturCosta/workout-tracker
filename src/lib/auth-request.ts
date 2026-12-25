import { ACCOUNT_HEADER } from "@/lib/account-header";

/** Signing in or out must end, or say that it failed, on a bad connection too. */
export const SEND_LIMIT_MS = 10_000;

/** Auth.js answers in JSON, `{ url }`, instead of opening its own pages. */
export async function postToAuth(
  action: string,
  values: Record<string, string> = {},
  headers: Record<string, string> = {}
) {
  const signal = AbortSignal.timeout(SEND_LIMIT_MS);
  const response = await fetch("/api/auth/csrf", { cache: "no-store", signal });
  const { csrfToken } = (await response.json()) as { csrfToken: string };
  return fetch(`/api/auth/${action}`, {
    method: "POST",
    headers: { "X-Auth-Return-Redirect": "1", ...headers },
    body: new URLSearchParams({ csrfToken, ...values }),
    signal,
  });
}

/**
 * Clears the session cookie if it is still of this account. Someone else may have signed
 * in from another tab. Without a connection the cookie stays.
 */
export async function endSessionOf(userId: string): Promise<void> {
  try {
    await postToAuth("signout", {}, { [ACCOUNT_HEADER]: userId });
  } catch {}
}
