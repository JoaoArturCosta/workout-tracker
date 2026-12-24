import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { IntlProvider } from "use-intl";

import { readPendingLocale, writePendingLocale } from "@/lib/i18n/pending-locale";
import { matchLocale, toLocale, type Locale } from "@/lib/i18n/locale";
import en from "@/messages/en.json";
import pt from "@/messages/pt-PT.json";

declare module "use-intl" {
  interface AppConfig {
    Locale: Locale;
    Messages: typeof en;
  }
}

const MESSAGES: Record<Locale, typeof en> = { en, "pt-PT": pt };
/** This device's copy of the account's language, for an offline start. */
const STORAGE_KEY = "locale";

/** Another tab adopted a language. A null key means it cleared everything. */
export const isLocaleChange = ({ key }: StorageEvent) =>
  key === STORAGE_KEY || key === null;

interface LocaleChoice {
  locale: Locale;
  /** Use the account's language here. Null follows the device. */
  adopt: (locale: Locale | null) => void;
  /** Use a language that no account holds yet. */
  pick: (locale: Locale) => void;
}

const LocaleContext = createContext<LocaleChoice | null>(null);

export function useLocaleChoice(): LocaleChoice {
  const choice = useContext(LocaleContext);
  if (!choice) throw new Error("useLocaleChoice needs a LocaleProvider.");
  return choice;
}

/**
 * Owns the language of the app. Render it only in the browser: the first
 * render reads this device's storage.
 */
export function LocaleProvider({ children }: { children: ReactNode }) {
  const [locale, setLocale] = useState(readLocale);

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (isLocaleChange(event)) setLocale(readLocale());
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const adopt = useCallback((next: Locale | null) => {
    try {
      if (next) window.localStorage.setItem(STORAGE_KEY, next);
      else window.localStorage.removeItem(STORAGE_KEY);
    } catch {}
    setLocale(next ?? matchLocale(navigator.languages));
  }, []);

  const pick = useCallback((next: Locale) => {
    writePendingLocale(next);
    setLocale(next);
  }, []);

  return (
    <LocaleScope locale={locale} adopt={adopt} pick={pick}>
      {children}
    </LocaleScope>
  );
}

/** Shows its children in one language. */
export function LocaleScope({
  locale,
  adopt,
  pick = adopt,
  onError,
  children,
}: Omit<LocaleChoice, "pick"> & {
  pick?: LocaleChoice["pick"];
  onError?: (error: Error) => void;
  children: ReactNode;
}) {
  const choice = useMemo(() => ({ locale, adopt, pick }), [locale, adopt, pick]);
  return (
    <LocaleContext.Provider value={choice}>
      <IntlProvider
        locale={locale}
        messages={MESSAGES[locale]}
        onError={onError}
      >
        {children}
      </IntlProvider>
    </LocaleContext.Provider>
  );
}

function readLocale(): Locale {
  let stored: string | null = null;
  try {
    stored = window.localStorage.getItem(STORAGE_KEY);
  } catch {}
  return readPendingLocale() ?? toLocale(stored) ?? matchLocale(navigator.languages);
}
