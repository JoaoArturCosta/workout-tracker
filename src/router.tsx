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
  }
  return router;
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
