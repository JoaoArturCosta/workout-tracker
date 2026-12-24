/** The server did not answer. The message and cause are those of `fetch`. */
export class NoAnswerError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : undefined, { cause });
    this.name = "NoAnswerError";
  }
}

/**
 * `fetch` for the API client, which reports a request without an answer and an
 * answer that it cannot read in the same way. Only the first throws this error.
 */
export const fetchAnswer = (input: RequestInfo | URL, init?: RequestInit) =>
  fetch(input, init).catch((cause: unknown) => {
    throw new NoAnswerError(cause);
  });
