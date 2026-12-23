import { createRouter } from "@tanstack/react-router";

import { AppLoading } from "@/components/app-loading";
import { NotFound } from "@/components/not-found";
import { appWasReplaced } from "@/lib/app-update";
import { routeTree } from "./routeTree.gen";

export function getRouter() {
  const router = createRouter({
    routeTree,
    scrollRestoration: true,
    defaultPreload: "intent",
    defaultPendingComponent: AppLoading,
    defaultPendingMinMs: 0,
    defaultNotFoundComponent: NotFound,
  });

  if (typeof window !== "undefined") {
    router.subscribe("onBeforeNavigate", ({ toLocation, pathChanged }) => {
      if (pathChanged && appWasReplaced()) {
        window.location.assign(toLocation.href);
      }
    });
    // A page's script is gone after a deploy. A full load gets the new one;
    // without a connection it would only lose what is on screen.
    window.addEventListener("vite:preloadError", (event) => {
      if (!navigator.onLine) return;
      event.preventDefault();
      window.location.reload();
    });
  }
  return router;
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
