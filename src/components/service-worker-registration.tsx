import { useEffect } from "react";

import { deleteLegacyCaches, markAppReplaced } from "@/lib/app-update";

/** Only a production build has a service worker. */
export function ServiceWorkerRegistration({
  enabled = import.meta.env.PROD,
}: {
  enabled?: boolean;
}) {
  useEffect(() => {
    if (!enabled || !("serviceWorker" in navigator)) return;
    const worker = navigator.serviceWorker;
    let registration: ServiceWorkerRegistration | undefined;

    const cleanUp = () => void deleteLegacyCaches().catch(() => undefined);
    // The first worker of a new install takes over too, but replaces nothing.
    let hadController = !!worker.controller;
    const onTakeover = () => {
      if (hadController) markAppReplaced();
      hadController = true;
    };
    worker.addEventListener("controllerchange", onTakeover);

    // Moving between pages does not look for a new version, and an installed
    // app can stay open for days.
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        registration?.update().catch(() => undefined);
      }
    };
    document.addEventListener("visibilitychange", onVisible);

    worker
      .register("/sw.js", { scope: "/" })
      .then((registered) => {
        registration = registered;
        return worker.ready;
      })
      .then(cleanUp)
      .catch((error: unknown) => {
        console.error("Service worker registration failed", error);
      });

    return () => {
      worker.removeEventListener("controllerchange", onTakeover);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [enabled]);

  return null;
}
