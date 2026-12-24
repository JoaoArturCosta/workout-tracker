import { createTRPCReact } from "@trpc/react-query";
import { httpBatchLink, httpLink, loggerLink, splitLink } from "@trpc/client";
import { type inferRouterInputs, type inferRouterOutputs } from "@trpc/server";

import { ACCOUNT_HEADER } from "@/lib/account-header";
import { fetchAnswer } from "@/lib/no-answer";
import { type AppRouter } from "@/server/api/root";

let account: string | null = null;

/** Whom the next requests are for: the account this tab shows data of. */
export function setRequestAccount(userId: string | null) {
  account = userId;
}

const linkOptions = {
  url: "/api/trpc",
  fetch: fetchAnswer,
  headers: () => (account ? { [ACCOUNT_HEADER]: account } : {}),
};

/** A set of type-safe react-query hooks for your tRPC API. */
export const api = createTRPCReact<AppRouter>();

export const trpcClient = api.createClient({
  links: [
    // Prints inputs and answers, which are health data.
    ...(import.meta.env.DEV ? [loggerLink()] : []),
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
