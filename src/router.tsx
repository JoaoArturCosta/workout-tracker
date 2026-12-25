import { createRouter } from "@tanstack/react-router";

import { AppLoading } from "@/components/app-loading";
import { NotFound } from "@/components/not-found";
import { mustReload } from "@/lib/app-update";
import { routeTree } from "./routeTree.gen";

const REVIEW_PATH = /^\/coach\/clients\/[^/]+\/weeks\/[^/]+$/;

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
      if (pathChanged && mustReload()) {
        window.location.assign(toLocation.href);
      }
    });
    // A new version removes the scripts of this one. While a check-in or the feedback
    // on a week is not saved the app does not reload, so it needs those of every page
    // by then.
    router.subscribe("onResolved", ({ toLocation: { pathname } }) => {
      if (pathname !== "/check-in" && !REVIEW_PATH.test(pathname)) return;
      for (const route of Object.values(router.routesById)) void router.loadRouteChunk(route);
    });
  }
  return router;
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
