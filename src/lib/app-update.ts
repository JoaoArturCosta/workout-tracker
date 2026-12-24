/**
 * What the page does when a new version of the app takes over: a new service
 * worker controls this tab, but its scripts are still the old version's.
 */

let replaced = false;

/** The next move to another page must load the document again. */
export const appWasReplaced = () => replaced;
export const markAppReplaced = () => {
  replaced = true;
};

/**
 * Reload as soon as a newer version of the app takes over, for an address that
 * this version does not know. Once in a tab for each version, so an address
 * that no version knows cannot reload forever. Returns how to stop waiting.
 */
export function reloadIntoNewVersion(): () => void {
  const worker = navigator.serviceWorker;
  // Without a worker in charge, the page came from the server just now.
  if (!worker?.controller) return () => undefined;
  const reload = () => {
    const key = `reloaded-from-${__BUILD_ID__}`;
    try {
      if (window.sessionStorage.getItem(key)) return;
      window.sessionStorage.setItem(key, "yes");
    } catch {
      return; // Nothing would stop the next reload.
    }
    window.location.reload();
  };
  if (appWasReplaced()) {
    reload();
    return () => undefined;
  }
  // Not sooner: until it takes over, a reload shows the old version again.
  worker.addEventListener("controllerchange", reload);
  worker
    .getRegistration()
    .then((registration) => registration?.update())
    .catch(() => undefined);
  return () => worker.removeEventListener("controllerchange", reload);
}

const LEGACY_SEEN_KEY = "legacy-caches-seen";
const LEGACY_GRACE_MS = 24 * 60 * 60 * 1000;

/** Named by `cacheId` in build/service-worker-plugin.ts. */
export const CACHE_PREFIX = "workout-tracker-";

/** The page this app's service worker shows for every address. */
export const SHELL_PATH = "/app-shell/";

/**
 * Whether this app can open without a connection. Its service worker stores
 * the shell last, so a stored shell means that nothing else is missing.
 */
async function appIsStored(names: string[]): Promise<boolean> {
  for (const name of names) {
    const requests = await (await caches.open(name)).keys();
    if (requests.some(({ url }) => new URL(url).pathname.startsWith(SHELL_PATH)))
      return true;
  }
  return false;
}

/**
 * Delete what the older app's service worker cached. Its scripts and styles
 * stay for a day, because a tab opened before the update may still need them.
 * Until this app is stored, everything stays: the older worker may still be in
 * charge, and its caches are then the only way to open without a connection.
 */
export async function deleteLegacyCaches(now = Date.now()): Promise<void> {
  const names = await caches.keys();
  const legacy = names.filter((name) => !name.startsWith(CACHE_PREFIX));
  if (legacy.length === 0) {
    window.localStorage.removeItem(LEGACY_SEEN_KEY);
    return;
  }
  if (!(await appIsStored(names.filter((name) => !legacy.includes(name)))))
    return;
  const seen = Number(window.localStorage.getItem(LEGACY_SEEN_KEY)) || now;
  window.localStorage.setItem(LEGACY_SEEN_KEY, String(seen));
  const expired = now - seen >= LEGACY_GRACE_MS;
  const holdsCode = (name: string) =>
    name.startsWith("workbox-precache") ||
    name === "static-js-assets" ||
    name === "static-style-assets";
  await Promise.all(
    legacy
      .filter((name) => expired || !holdsCode(name))
      .map((name) => caches.delete(name))
  );
}
