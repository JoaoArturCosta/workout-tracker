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
    // Every page is `ssr: false`, but the build drops that from browser code
    // and the document restores it only for the route it was made for. The
    // service worker's document is made for another one, and React would then
    // find the page where the document has the loading screen.
    for (const route of Object.values(router.routesById)) {
      if (!route.isRoot) route.options.ssr = false;
    }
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
