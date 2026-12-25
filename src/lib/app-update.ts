/**
 * What the page does when a new version of the app takes over: a new service
 * worker controls this tab, but its scripts are still the old version's.
 */

let replaced = false;
const holds = new Set<symbol>();

export const markAppReplaced = () => {
  replaced = true;
};
/**
 * While something that was typed is only in the memory of the page, it does not reload.
 * Returns how to let go. Others can hold it at the same time.
 */
export const holdReload = () => {
  const hold = Symbol();
  holds.add(hold);
  return () => void holds.delete(hold);
};
/** The next move to another page must load the document again. */
export const mustReload = () => replaced && holds.size === 0;

/** A new version that installs slower than this no longer keeps anyone waiting. */
const INSTALL_LIMIT_MS = 30_000;

/** Not a constant: the build reads this file too, and has no build ID yet. */
const reloadKey = () => `reloaded-from-${__BUILD_ID__}`;

/** Whether this tab may still reload. Not if nothing would stop the next one. */
function canReload(): boolean {
  if (holds.size > 0) return false;
  try {
    return !window.sessionStorage.getItem(reloadKey());
  } catch {
    return false;
  }
}

/**
 * Reload as soon as a newer version of the app takes over, for an address that
 * this version does not know. Once in a tab for each version, so an address
 * that no version knows cannot reload forever.
 *
 * Calls `giveUp` when no newer version is on its way, which can be at once. It
 * still reloads if one takes over after that. Returns how to stop waiting.
 */
export function reloadIntoNewVersion(giveUp: () => void): () => void {
  const worker = navigator.serviceWorker;
  // Without a worker in charge, the page came from the server just now.
  if (!worker?.controller || !canReload()) {
    giveUp();
    return () => undefined;
  }
  const limit = window.setTimeout(giveUp, INSTALL_LIMIT_MS);
  const stop = () => {
    window.clearTimeout(limit);
    worker.removeEventListener("controllerchange", reload);
  };
  const reload = () => {
    stop();
    if (!canReload()) return giveUp();
    try {
      window.sessionStorage.setItem(reloadKey(), "yes");
    } catch {
      return giveUp();
    }
    window.location.reload();
  };
  if (replaced) {
    reload();
    return stop;
  }
  // Not sooner: until it takes over, a reload shows the old version again.
  worker.addEventListener("controllerchange", reload);
  if (navigator.onLine) void followUpdate(worker, giveUp);
  else giveUp();
  return stop;
}

/** Look for a newer version. Calls `giveUp` if there is none or it fails. */
async function followUpdate(worker: ServiceWorkerContainer, giveUp: () => void) {
  try {
    const registration = await worker.getRegistration();
    // Answers once an install has started, not when it is done.
    await registration?.update();
    const next = registration?.installing ?? registration?.waiting;
    next?.addEventListener("statechange", () => {
      if (next.state === "redundant") giveUp();
    });
    const takingOver = registration?.active !== worker.controller;
    if (!registration || (!next && !takingOver)) giveUp();
  } catch {
    giveUp();
  }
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
