import {
  render as renderBare,
  type RenderOptions,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { IntlProvider } from "use-intl";

import { LocaleScope } from "@/components/locale-provider";
import en from "@/messages/en.json";

const fail = (error: Error) => {
  throw error;
};

/** The app in English, whatever the language of this machine. */
export function English({ children }: { children: ReactNode }) {
  return (
    <LocaleScope locale="en" adopt={() => {}} onError={fail}>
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

const READ_ALOUD = ["aria-label", "alt", "placeholder", "title"];

/**
 * The words on the page that did not come from a message, except those in
 * `allowed`: the brand, language names and data of the test.
 */
export function untranslatedText(allowed: string[] = []): string[] {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const texts: string[] = [];
  while (walker.nextNode()) texts.push(walker.currentNode.textContent ?? "");
  for (const element of document.body.querySelectorAll("*")) {
    for (const name of READ_ALOUD) texts.push(element.getAttribute(name) ?? "");
  }
  return texts
    .map((text) =>
      allowed
        .reduce((rest, word) => rest.replaceAll(word, ""), text.replace(/⟦[^⟧]*⟧/g, ""))
        .trim()
    )
    .filter((text) => /\p{L}/u.test(text));
}
