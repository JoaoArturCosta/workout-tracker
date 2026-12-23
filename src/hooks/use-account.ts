"use client";

import { useEffect, useState } from "react";
import { useSession } from "next-auth/react";

/** A bad connection must not keep the athlete from a workout stored here. */
const MAX_WAIT_MS = 3_000;
const LAST_ACCOUNT_KEY = "last-account";

/**
 * Whose stored workouts to use: the signed-in account's or, while signed out,
 * offline or waiting too long for an answer, those of the last account that
 * signed in on this device. `userId` is null if there never was one, and
 * `known` is false while the answer may still come.
 */
export function useAccount(): { userId: string | null; known: boolean } {
  const { data, status } = useSession();
  const signedIn = data?.user?.id ?? null;
  /** Undefined until this device's storage was read. */
  const [last, setLast] = useState<string | null>();
  const [waited, setWaited] = useState(false);

  useEffect(() => {
    // Kept in memory too: storage can be blocked, and one failed session check
    // must not hide the open workout.
    setLast((previous) => signedIn ?? readLastAccount() ?? previous ?? null);
  }, [signedIn]);
  useEffect(() => {
    const timer = window.setTimeout(() => setWaited(true), MAX_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, []);

  return {
    userId: signedIn ?? last ?? null,
    known:
      signedIn !== null ||
      (last !== undefined && (status !== "loading" || waited)),
  };
}

/** The last account that signed in on this device. */
export function readLastAccount(): string | null {
  try {
    return window.localStorage.getItem(LAST_ACCOUNT_KEY);
  } catch {
    return null;
  }
}

/** Call from every page, so the last account is never an earlier one. */
export function writeLastAccount(userId: string) {
  try {
    window.localStorage.setItem(LAST_ACCOUNT_KEY, userId);
  } catch {}
}
