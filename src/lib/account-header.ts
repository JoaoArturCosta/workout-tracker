/**
 * Names the account a request is meant for. The cookie can already belong to
 * another one, because the account can change in another tab. The server then
 * treats the request as signed out instead of answering for the wrong account.
 */
export const ACCOUNT_HEADER = "x-account-id";

/** The session, unless the request was meant for another account. */
export function sessionFor<T extends { user: { id: string } }>(
  session: T | null,
  accountId: string | string[] | undefined
): T | null {
  return accountId && accountId !== session?.user.id ? null : session;
}
