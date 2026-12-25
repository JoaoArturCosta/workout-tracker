import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";

import { clearDeletedNotice, finishForgetting, forgetAccount } from "@/lib/deleted-account";
import { withPendingLocale } from "@/lib/i18n/pending-locale";
import { stopAlerts } from "@/lib/stop-alerts";
import type { DeletedSession, Session } from "@/server/auth/session-cookie";

export type SessionState =
  | { status: "loading"; data: null }
  | { status: "authenticated"; data: Session }
  | {
      status: "unauthenticated";
      data: null;
      /** "unreachable": the server did not answer, so nobody knows. */
      reason: "signed-out" | "unreachable";
    };

const LOADING: SessionState = { status: "loading", data: null };
const SessionContext = createContext<SessionState>(LOADING);

export const useSession = () => useContext(SessionContext);

type Answer =
  | { reached: true; session: Session | null; /** The device leaves by itself. */ deleted?: true }
  | { reached: false };

/**
 * Every session answer renews the cookie. One that arrives after signing out
 * would sign the account in again, so the two never overlap in this tab.
 */
const asking = new Map<Promise<Answer>, AbortController>();
let leaving: Promise<boolean> | undefined;

/** Signing out must end, or say that it failed, on a bad connection too. */
const CHECK_LIMIT_MS = 3_000;
const SEND_LIMIT_MS = 10_000;

async function askServer(): Promise<Answer> {
  if (leaving) await leaving;
  const stop = new AbortController();
  const answer = fetchSession(stop.signal);
  asking.set(answer, stop);
  void answer.then(() => asking.delete(answer));
  return answer;
}

async function fetchSession(signal: AbortSignal): Promise<Answer> {
  try {
    const response = await fetch("/api/auth/session", {
      // Without the cache, a request need not wait for a stuck one before it.
      cache: "no-store",
      signal,
    });
    if (!response.ok) return { reached: false };
    const answer = (await response.json()) as Session | DeletedSession | null;
    if (answer && "user" in answer && answer.user) {
      clearDeletedNotice();
      return { reached: true, session: answer };
    }
    // Nothing but this code lets the device remove data.
    if (answer && "code" in answer && answer.code === "ACCOUNT_DELETED" && answer.accountId) {
      void forgetAccount(answer.accountId);
      return { reached: true, session: null, deleted: true };
    }
    return { reached: true, session: null };
  } catch {
    return { reached: false };
  }
}

/** Who is signed in now. Null also when the server can't be reached. */
export async function getSession(): Promise<Session | null> {
  const answer = await askServer();
  return answer.reached ? answer.session : null;
}

/**
 * Goes to Google, which returns to `to`. False, staying here, if that could not
 * start.
 */
export async function signIn(to = window.location.href): Promise<boolean> {
  const callbackUrl = withPendingLocale(new URL(to, window.location.href)).href;
  try {
    const response = await postToAuth("signin/google", { callbackUrl });
    const { url } = (await response.json()) as { url: string };
    // A refusal is a 200 too, with the address of an error page.
    if (new URL(url).searchParams.has("error")) return false;
    window.location.assign(url);
    return true;
  } catch {
    return false;
  }
}

/**
 * Signs out here and in the other tabs, then opens Home. False, changing
 * nothing, if the server did not do it.
 */
export async function signOut(): Promise<boolean> {
  leaving = endSession();
  const sent = await leaving;
  leaving = undefined;
  if (!sent) return false;
  const confirmation = askServer();
  await finishAsking(SEND_LIMIT_MS);
  const answer = await confirmation;
  if (!answer.reached || answer.session) return false;
  await stopAlerts();
  tellOtherTabs();
  // A full load, so no data of this account stays in memory.
  window.location.assign("/");
  return true;
}

/**
 * After this device deleted the account. It asks for the session and so hears of it like
 * every other device, which removes the data and clears the cookie. Without that answer
 * the next page asks again.
 */
export async function leaveDeletedAccount(): Promise<void> {
  const asked = askServer();
  await finishAsking(SEND_LIMIT_MS);
  const answer = await asked;
  if (!answer.reached || !answer.deleted) window.location.replace("/");
}

/** Drops the running session checks that take too long to answer. */
async function finishAsking(limitMs: number) {
  const stop = setTimeout(() => {
    for (const check of asking.values()) check.abort();
  }, limitMs);
  await Promise.all(asking.keys());
  clearTimeout(stop);
}

/** False if the request did not get through. */
async function endSession(): Promise<boolean> {
  await finishAsking(CHECK_LIMIT_MS);
  try {
    await postToAuth("signout");
    return true;
  } catch {
    return false;
  }
}

/** Auth.js answers in JSON, `{ url }`, instead of opening its own pages. */
async function postToAuth(action: string, values: Record<string, string> = {}) {
  const signal = AbortSignal.timeout(SEND_LIMIT_MS);
  const response = await fetch("/api/auth/csrf", { cache: "no-store", signal });
  const { csrfToken } = (await response.json()) as { csrfToken: string };
  return fetch(`/api/auth/${action}`, {
    method: "POST",
    headers: { "X-Auth-Return-Redirect": "1" },
    body: new URLSearchParams({ csrfToken, ...values }),
    signal,
  });
}

/**
 * How tabs tell each other that the account may have changed. The key and
 * value are NextAuth's, so tabs of the older app hear it as well.
 */
const TABS_KEY = "nextauth.message";

function tellOtherTabs() {
  try {
    window.localStorage.setItem(
      TABS_KEY,
      JSON.stringify({
        event: "session",
        data: { trigger: "getSession" },
        timestamp: Math.floor(Date.now() / 1000),
      })
    );
  } catch {}
}

/**
 * Asks who is signed in on open, and again whenever that may have changed: the
 * tab is shown, the connection returns, or another tab was opened.
 */
export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<SessionState>(LOADING);

  useEffect(() => {
    let latest = 0;
    const refresh = async () => {
      const request = ++latest;
      const answer = await askServer();
      if (request !== latest) return;
      setState((previous) => {
        if (!answer.reached) {
          // A lost connection does not sign anyone out.
          return previous.status === "authenticated"
            ? previous
            : { status: "unauthenticated", data: null, reason: "unreachable" };
        }
        return answer.session
          ? { status: "authenticated", data: answer.session }
          : { status: "unauthenticated", data: null, reason: "signed-out" };
      });
    };

    void finishForgetting();
    void refresh().then(tellOtherTabs);
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    const onOnline = () => void refresh();
    const onStorage = ({ key, newValue }: StorageEvent) => {
      if (key === TABS_KEY && newValue) void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onOnline);
    window.addEventListener("storage", onStorage);
    return () => {
      latest = -1;
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  return (
    <SessionContext.Provider value={state}>{children}</SessionContext.Provider>
  );
}
