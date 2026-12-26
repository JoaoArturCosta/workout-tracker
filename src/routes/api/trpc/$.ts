import { createFileRoute } from "@tanstack/react-router";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";

import { env } from "@/env.mjs";
import { logServerError } from "@/server/api/log-error";
import { appRouter } from "@/server/api/root";
import { createTRPCContext } from "@/server/api/trpc";

const handler = async ({ request }: { request: Request }) => {
  const response = await fetchRequestHandler({
    endpoint: "/api/trpc",
    req: request,
    router: appRouter,
    createContext: ({ req }) => createTRPCContext(req.headers),
    onError: ({ path, error }) => {
      logServerError({ path, error });
      if (
        env.NODE_ENV === "development" &&
        error.code !== "INTERNAL_SERVER_ERROR"
      ) {
        console.error(
          `❌ tRPC failed on ${path ?? "<no-path>"}: ${error.message}`
        );
      }
    },
  });
  // Health data. Without this, the browser keeps it on disk after a sign-out.
  response.headers.set("Cache-Control", "private, no-cache, no-store");
  return response;
};

export const Route = createFileRoute("/api/trpc/$")({
  server: { handlers: { GET: handler, POST: handler } },
});
