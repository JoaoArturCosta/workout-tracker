import { endSessionOf } from "@/lib/auth-request";
import { removeWorkoutsOf } from "@/lib/offline-workouts/store";
import { stopAlerts } from "@/lib/stop-alerts";

/**
 * What a device does when the server says that an account was deleted: it removes what
 * it holds of that person and shows the signed-out page. Everything of other people stays,
 * and so does the device's own id. Call this only with an id that the server named with
 * ACCOUNT_DELETED. A 401 or an empty session says nothing about an account.
 */

/** The ids still to remove. It tells the other tabs, and outlives a closed one. */
const PENDING_KEY = "accounts-to-forget";
/** The id that brought this tab to the signed-out page. */
const NOTICE_KEY = "account-deleted";

const running = new Map<string, Promise<void>>();

export function forgetAccount(userId: string): Promise<void> {
  const started = running.get(userId);
  if (started) return started;
  const run = forget(userId).finally(() => running.delete(userId));
  running.set(userId, run);
  return run;
}

async function forget(userId: string) {
  const pending = readPending();
  if (!pending.includes(userId)) writePending([...pending, userId]);
  // Not before everything is gone: the server says it again for as long as this browser
  // sends that cookie, so a device that stopped halfway hears of it once more.
  if (await remove(userId)) await endSessionOf(userId);
  await stopAlerts();
  const news = leaveNotice(userId);
  // A full load, so nothing stays in memory. The signed-out page loads itself once only:
  // a browser that could not sign out hears the same answer again, for ever.
  if (news || window.location.pathname !== "/") window.location.replace("/");
}

/**
 * On open: ends what a closed tab began. Also after a removal that went well, because the
 * page before this one may have stored an answer that was still on its way. Call it once
 * the server has said who is signed in: a backup can bring an account back, and nothing of
 * someone who is signed in may go.
 */
export async function finishForgetting(signedIn: string | null): Promise<void> {
  if (signedIn) writePending(readPending().filter((id) => id !== signedIn));
  for (const userId of readPending()) {
    if (!signedIn) leaveNotice(userId);
    if (await remove(userId)) {
      writePending(readPending().filter((id) => id !== userId));
    }
  }
}

/** Calls back with each account that another tab removes. */
export function onAccountForgotten(callback: (userId: string) => void): () => void {
  const listener = ({ key, oldValue, newValue }: StorageEvent) => {
    if (key !== PENDING_KEY) return;
    // The list also changes when one goes. Those left are for the next page that opens.
    const before = parseIds(oldValue);
    parseIds(newValue)
      .filter((id) => !before.includes(id))
      .forEach(callback);
  };
  window.addEventListener("storage", listener);
  return () => window.removeEventListener("storage", listener);
}

/** False if it could not remove everything. Then the next page that opens tries again. */
async function remove(userId: string): Promise<boolean> {
  try {
    removeKeysOf(userId);
    await removeWorkoutsOf(userId);
    return true;
  } catch (error) {
    console.error("Could not remove a deleted account's data", error);
    return false;
  }
}

/** A key of one person is named after their id or holds it. */
function removeKeysOf(userId: string) {
  const { localStorage } = window;
  const keys = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index));
  for (const key of keys) {
    if (key === null) continue;
    if (key.includes(userId) || localStorage.getItem(key) === userId) {
      localStorage.removeItem(key);
    }
  }
}

function parseIds(value: string | null): string[] {
  try {
    const ids: unknown = JSON.parse(value ?? "[]");
    return Array.isArray(ids) ? ids.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
}

function readPending(): string[] {
  try {
    return parseIds(window.localStorage.getItem(PENDING_KEY));
  } catch {
    return [];
  }
}

function writePending(ids: string[]) {
  try {
    if (ids.length > 0) window.localStorage.setItem(PENDING_KEY, JSON.stringify(ids));
    else window.localStorage.removeItem(PENDING_KEY);
  } catch {}
}

/** False if this tab already says it, or cannot remember that it does. */
function leaveNotice(userId: string): boolean {
  try {
    if (window.sessionStorage.getItem(NOTICE_KEY) === userId) return false;
    window.sessionStorage.setItem(NOTICE_KEY, userId);
    return true;
  } catch {
    return false;
  }
}

/** Whether the signed-out page has to say why nobody is signed in. */
export function wasAccountDeleted(): boolean {
  try {
    return window.sessionStorage.getItem(NOTICE_KEY) !== null;
  } catch {
    return false;
  }
}

/** Someone is signed in, so it is about nobody here any more. */
export function clearDeletedNotice() {
  try {
    window.sessionStorage.removeItem(NOTICE_KEY);
  } catch {}
}
