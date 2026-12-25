import { toLocale, type Locale } from "@/lib/i18n/locale";

// A language picked before anyone signed in stays in the address, `?lang=`. So it
// survives a reload, a copied link and the way to Google and back, and never waits
// on a shared phone for the next account.

const NAME = "lang";

export const readPendingLocale = (): Locale | null =>
  toLocale(new URLSearchParams(window.location.search).get(NAME));

/** Null clears it. */
export function writePendingLocale(locale: Locale | null) {
  const url = new URL(window.location.href);
  if (locale) url.searchParams.set(NAME, locale);
  else url.searchParams.delete(NAME);
  if (url.href === window.location.href) return;
  // The router keeps the position of the page in the state.
  window.history.replaceState(window.history.state, "", url);
}

export function withPendingLocale(url: URL): URL {
  const locale = readPendingLocale();
  if (locale) url.searchParams.set(NAME, locale);
  return url;
}
