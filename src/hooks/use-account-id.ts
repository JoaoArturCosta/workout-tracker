"use client";

import { useSession } from "next-auth/react";

/** The signed-in account, or null while signed out, loading or offline. */
export const useAccountId = (): string | null =>
  useSession().data?.user?.id ?? null;
