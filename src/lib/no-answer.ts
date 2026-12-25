/** The server did not answer. The message and cause are those of `fetch`. */
export class NoAnswerError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : undefined, { cause });
    this.name = "NoAnswerError";
  }
}

/**
 * What tRPC hands its `fetch`. It types a body as any `Uint8Array`, which
 * TypeScript 5.9 no longer lets `fetch` take. tRPC only ever sends text.
 */
type ClientInit = Omit<RequestInit, "body"> & {
  body?: RequestInit["body"] | Uint8Array;
};

/**
 * `fetch` for the API client, which reports a request without an answer and an
 * answer that it cannot read in the same way. Only the first throws this error.
 */
export const fetchAnswer = (input: RequestInfo | URL, init?: ClientInit) =>
  fetch(input, init as RequestInit).catch((cause: unknown) => {
    throw new NoAnswerError(cause);
  });
