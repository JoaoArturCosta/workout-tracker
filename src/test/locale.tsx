import {
  render as renderBare,
  type RenderOptions,
} from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { IntlProvider } from "use-intl";

import { LocaleScope } from "@/components/locale-provider";
import type { Locale } from "@/lib/i18n/locale";
import en from "@/messages/en.json";

const fail = (error: Error) => {
  throw error;
};

const inLocale = (locale: Locale) =>
  function InLocale({ children }: { children: ReactNode }) {
    return (
      <LocaleScope locale={locale} adopt={() => {}} onError={fail}>
        {children}
      </LocaleScope>
    );
  };

/** The app in English, whatever the language of this machine. */
export const English = inLocale("en");
export const Portuguese = inLocale("pt-PT");

/** Changes the language of what `Switching` holds. */
export let speak: (locale: Locale) => void;

/** The app in English, until `speak` changes that. */
export function Switching({ children }: { children: ReactNode }) {
  const [locale, setLocale] = useState<Locale>("en");
  speak = setLocale;
  return (
    <LocaleScope locale={locale} adopt={() => {}} onError={fail}>
      {children}
    </LocaleScope>
  );
}

/** Testing Library's `render`, in English. */
export const render = (ui: ReactNode, options?: RenderOptions) =>
  renderBare(ui, { wrapper: English, ...options });

type Messages = { [key: string]: string | Messages };

const mark = (messages: Messages): Messages =>
  Object.fromEntries(
    Object.entries(messages).map(([key, value]) => [
      key,
      typeof value === "string" ? `⟦${value}⟧` : mark(value),
    ])
  );
const marked = mark(en) as typeof en;

/** The app with every message in ⟦ ⟧, for `untranslatedText`. */
export function Marked({ children }: { children: ReactNode }) {
  return (
    <English>
      <IntlProvider locale="en" messages={marked} onError={fail}>
        {children}
      </IntlProvider>
    </English>
  );
}

/** Without its marked messages, also where one holds another. */
const unmarked = (text: string): string => {
  const rest = text.replace(/⟦[^⟦⟧]*⟧/g, "");
  return rest === text ? text : unmarked(rest);
};

const READ_ALOUD = ["aria-label", "alt", "placeholder", "title"];

/**
 * The words on the page that did not come from a message, except those in
 * `allowed`: the brand, language names and data of the test. A value given to
 * a message counts as part of it, so check labels such as a status in a
 * Portuguese render.
 */
export function untranslatedText(allowed: string[] = []): string[] {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const texts: string[] = [];
  while (walker.nextNode()) {
    const { parentElement, textContent } = walker.currentNode;
    // Reads out what the page also shows, and can still hold the words of an
    // earlier test.
    if (parentElement?.closest("[data-ui-sdk-announcer]")) continue;
    // Out of sight: the value of a Select, for its form.
    if (parentElement?.closest('[data-slot="select-form-input"]')) continue;
    texts.push(textContent ?? "");
  }
  for (const element of document.body.querySelectorAll("*")) {
    for (const name of READ_ALOUD) texts.push(element.getAttribute(name) ?? "");
  }
  return texts
    .map((text) =>
      allowed
        .reduce((rest, word) => rest.replaceAll(word, ""), unmarked(text))
        .trim()
    )
    .filter((text) => /\p{L}/u.test(text));
}
