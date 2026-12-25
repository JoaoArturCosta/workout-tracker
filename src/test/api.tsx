import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { RenderOptions } from "@testing-library/react";
import { TRPCClientError } from "@trpc/client";
import { observable } from "@trpc/server/observable";
import type { ReactNode } from "react";
import { vi } from "vitest";

import { ConfirmHost } from "@/components/ui/confirm";
import { Toaster } from "@/components/ui/toast";
import { NoAnswerError } from "@/lib/no-answer";
import { api } from "@/lib/trpc";
import { English, render } from "@/test/locale";

/** Answers a request with a refusal, in the shape our API sends it. */
export function refuse(httpStatus: number, code: string, message = ""): never {
  throw TRPCClientError.from({
    error: { message, code: -32000, data: { httpStatus, code, domainErrorCode: code } },
  } as never);
}

/**
 * What the server answers, by procedure path. A plain error is one that gets
 * no answer; `refuse` answers with one.
 */
export type Handlers = Record<string, (input: never) => unknown>;

/** Render with the real API hooks and cache, answered by `handlers`. */
export function renderWithApi(
  ui: ReactNode,
  handlers: Handlers,
  { wrapper = English }: Pick<RenderOptions, "wrapper"> = {}
) {
  const queryClient = new QueryClient({
    // As in `Providers`, except that nothing is tried again.
    defaultOptions: {
      queries: { retry: false, staleTime: 5 * 60 * 1000, refetchOnWindowFocus: false },
    },
  });
  const request = vi.fn((path: string, input: unknown) => {
    const handler = handlers[path];
    if (!handler) throw new Error(`No handler for ${path}`);
    return handler(input as never);
  });
  const client = api.createClient({
    links: [
      () =>
        ({ op }) =>
          observable((observer) => {
            Promise.resolve()
              .then(() => request(op.path, op.input))
              .then(
                (data) => {
                  observer.next({ result: { type: "data", data } });
                  observer.complete();
                },
                (error: unknown) =>
                  observer.error(
                    error instanceof TRPCClientError
                      ? error
                      : TRPCClientError.from(new NoAnswerError(error))
                  )
              );
          }),
    ],
  });
  const wrap = (children: ReactNode) => (
    <api.Provider client={client} queryClient={queryClient}>
      <QueryClientProvider client={queryClient}>
        {children}
        <ConfirmHost />
        <Toaster />
      </QueryClientProvider>
    </api.Provider>
  );
  const view = render(wrap(ui), { wrapper });
  return {
    request,
    queryClient,
    unmount: view.unmount,
    show: (next: ReactNode) => view.rerender(wrap(next)),
  };
}
