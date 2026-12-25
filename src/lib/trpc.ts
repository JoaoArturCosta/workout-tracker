import { createTRPCReact } from "@trpc/react-query";
import {
  httpBatchLink,
  httpLink,
  loggerLink,
  splitLink,
  type TRPCLink,
} from "@trpc/client";
import { type inferRouterInputs, type inferRouterOutputs } from "@trpc/server";
import { tap } from "@trpc/server/observable";

import { ACCOUNT_HEADER } from "@/lib/account-header";
import { forgetAccount } from "@/lib/deleted-account";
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

/** Any request can be the first to hear that the account was deleted on another device. */
const forgetDeletedAccount: TRPCLink<AppRouter> = () => ({ op, next }) =>
  next(op).pipe(
    tap({
      error: ({ data }) => {
        if (data?.domainErrorCode === "ACCOUNT_DELETED" && data.deletedAccountId) {
          void forgetAccount(data.deletedAccountId);
        }
      },
    })
  );

/** A set of type-safe react-query hooks for your tRPC API. */
export const api = createTRPCReact<AppRouter>();

export const trpcClient = api.createClient({
  links: [
    // Prints inputs and answers, which are health data.
    ...(import.meta.env.DEV ? [loggerLink()] : []),
    forgetDeletedAccount,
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
