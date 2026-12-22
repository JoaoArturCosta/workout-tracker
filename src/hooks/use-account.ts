"use client";

import { useSession } from "next-auth/react";

/** The signed-in account. `userId` is null while signed out or offline. */
export function useAccount(): { userId: string | null; known: boolean } {
  const { data, status } = useSession();
  return { userId: data?.user?.id ?? null, known: status !== "loading" };
}
