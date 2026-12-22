"use client";

import { useEffect, useState } from "react";
import { useSession } from "next-auth/react";

/** A bad connection must not keep the athlete from a workout stored here. */
const MAX_WAIT_MS = 3_000;

/**
 * The signed-in account. `userId` is null while signed out or offline, and
 * `known` is false until that is settled or took too long.
 */
export function useAccount(): { userId: string | null; known: boolean } {
  const { data, status } = useSession();
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setWaited(true), MAX_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, []);
  return {
    userId: data?.user?.id ?? null,
    known: status !== "loading" || waited,
  };
}
