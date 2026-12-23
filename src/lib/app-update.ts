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

const LEGACY_SEEN_KEY = "legacy-caches-seen";
const LEGACY_GRACE_MS = 24 * 60 * 60 * 1000;

/** Named by `cacheId` in build/service-worker-plugin.ts. */
export const CACHE_PREFIX = "workout-tracker-";

/**
 * Delete what the older app's service worker cached. Its scripts and styles
 * stay for a day, because a tab opened before the update may still need them.
 */
export async function deleteLegacyCaches(now = Date.now()): Promise<void> {
  const legacy = (await caches.keys()).filter(
    (name) => !name.startsWith(CACHE_PREFIX)
  );
  if (legacy.length === 0) {
    window.localStorage.removeItem(LEGACY_SEEN_KEY);
    return;
  }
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
