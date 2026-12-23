import { createTRPCReact } from "@trpc/react-query";
import { httpBatchLink, httpLink, loggerLink, splitLink } from "@trpc/client";
import { type inferRouterInputs, type inferRouterOutputs } from "@trpc/server";

import { ACCOUNT_HEADER } from "@/lib/account-header";
import { type AppRouter } from "@/server/api/root";

const getBaseUrl = () => {
  if (typeof window !== "undefined") return ""; // browser should use relative url
  if (process.env.NEXTAUTH_URL) return process.env.NEXTAUTH_URL; // SSR should use NEXTAUTH_URL
  return `http://localhost:${process.env.PORT ?? 3000}`; // dev SSR should use localhost
};

let account: string | null = null;

/** Whom the next requests are for: the account this tab shows data of. */
export function setRequestAccount(userId: string | null) {
  account = userId;
}

const linkOptions = {
  url: `${getBaseUrl()}/api/trpc`,
  headers: () => (account ? { [ACCOUNT_HEADER]: account } : {}),
};

/** A set of type-safe react-query hooks for your tRPC API. */
export const api = createTRPCReact<AppRouter>();

export const trpcClient = api.createClient({
  links: [
    loggerLink({
      enabled: (opts) =>
        process.env.NODE_ENV === "development" ||
        (opts.direction === "down" && opts.result instanceof Error),
    }),
    // Queued workout commands go alone, so a slow query can't hold them up.
    splitLink({
      condition: (op) => op.context.skipBatch === true,
      true: httpLink(linkOptions),
      false: httpBatchLink(linkOptions),
    }),
  ],
});

/**
 * Inference helper for inputs.
 *
 * @example type HelloInput = RouterInputs['example']['hello']
 */
export type RouterInputs = inferRouterInputs<AppRouter>;

/**
 * Inference helper for outputs.
 *
 * @example type HelloOutput = RouterOutputs['example']['hello']
 */
export type RouterOutputs = inferRouterOutputs<AppRouter>;
