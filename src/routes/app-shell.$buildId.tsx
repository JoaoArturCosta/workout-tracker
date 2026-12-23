import { useEffect } from "react";
import { createFileRoute, useNavigate } from "@tanstack/react-router";

/**
 * The document that the service worker stores and shows for every page, also
 * without a connection. Its address names the build: a worker that installs
 * while another build goes live must fail and try again, not store a document
 * whose scripts it does not have.
 */
export const Route = createFileRoute("/app-shell/$buildId")({
  ssr: false,
  server: {
    handlers: {
      GET: ({ params, next }) =>
        params.buildId === __BUILD_ID__
          ? next()
          : new Response("Another build", {
              status: 404,
              headers: { "Cache-Control": "no-store" },
            }),
    },
  },
  component: AppShell,
});

function AppShell() {
  const navigate = useNavigate();
  useEffect(() => {
    // Only someone who opened this very address gets here for long.
    if (window.location.pathname.startsWith("/app-shell/")) {
      void navigate({ to: "/", replace: true });
    }
  }, [navigate]);
  return null;
}
