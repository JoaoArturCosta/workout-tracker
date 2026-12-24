import { createFileRoute } from "@tanstack/react-router";
import { setResponseStatus } from "@tanstack/react-start/server";

import { NotFound } from "@/components/not-found";

/**
 * Every unknown address. A route of its own, because the service worker's
 * document can only become a page that starts with the loading screen.
 */
export const Route = createFileRoute("/$")({
  ssr: false,
  server: {
    handlers: {
      ANY: ({ next }) => {
        setResponseStatus(404);
        return next();
      },
    },
  },
  component: NotFound,
});
