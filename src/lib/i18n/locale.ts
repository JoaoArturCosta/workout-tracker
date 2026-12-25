export const LOCALES = ["en", "pt-PT"] as const;
export type Locale = (typeof LOCALES)[number];

const DEFAULT_LOCALE: Locale = "en";

/** Each language in its own words, so that nobody has to read another one. */
export const LOCALE_NAMES: Record<Locale, string> = {
  en: "English",
  "pt-PT": "Português",
};

/** Null for anything that is not one of our languages. */
export function toLocale(value: unknown): Locale | null {
  return LOCALES.find((locale) => locale === value) ?? null;
}

/** The first language of the device that we have, whatever its region. */
export function matchLocale(languages: readonly string[]): Locale {
  for (const language of languages) {
    const base = language.toLowerCase().split("-")[0];
    const match = LOCALES.find((locale) => locale.split("-")[0] === base);
    if (match) return match;
  }
  return DEFAULT_LOCALE;
}
