import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";

/** The signed-in account, as `/api/auth/session` returns it. */
export interface Session {
  user: {
    id: string;
    name?: string | null;
    email?: string | null;
    image?: string | null;
  };
  expires: string;
}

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

type Answer = { reached: true; session: Session | null } | { reached: false };

async function askServer(): Promise<Answer> {
  try {
    const response = await fetch("/api/auth/session");
    if (!response.ok) return { reached: false };
    const session = (await response.json()) as Session | null;
    return { reached: true, session: session?.user ? session : null };
  } catch {
    return { reached: false };
  }
}

/** Who is signed in now. Null also when the server can't be reached. */
export async function getSession(): Promise<Session | null> {
  const answer = await askServer();
  return answer.reached ? answer.session : null;
}

/** Opens the sign-in page, which returns here. */
export function signIn() {
  const callbackUrl = encodeURIComponent(window.location.href);
  window.location.assign(`/api/auth/signin?callbackUrl=${callbackUrl}`);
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
