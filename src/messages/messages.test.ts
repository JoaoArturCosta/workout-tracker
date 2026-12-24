import { createTranslator, type AbstractIntlMessages } from "use-intl/core";
import { describe, expect, it } from "vitest";

import en from "./en.json";
import pt from "./pt-PT.json";

/** Every message by its full key, as in "nav.templates". */
function flatten(messages: AbstractIntlMessages, path = ""): Record<string, string> {
  return Object.assign(
    {},
    ...Object.entries(messages).map(([key, value]) =>
      typeof value === "string"
        ? { [path + key]: value }
        : flatten(value, `${path}${key}.`)
    )
  );
}

/** The names a message asks for, as in "{name}" or "{count, plural, …}". */
const args = (message: string) =>
  [...new Set([...message.matchAll(/\{\s*(\w+)\s*[,}]/g)].map(([, name]) => name))].sort();

const english = flatten(en);
const portuguese = flatten(pt);

describe("messages", () => {
  it("has the same keys in every language", () => {
    expect(Object.keys(portuguese)).toEqual(Object.keys(english));
  });

  it("asks for the same values in every language", () => {
    const argsOf = (messages: Record<string, string>) =>
      Object.fromEntries(Object.entries(messages).map(([key, text]) => [key, args(text)]));
    expect(argsOf(portuguese)).toEqual(argsOf(english));
  });

  it.each([
    ["en", en, english],
    ["pt-PT", pt, portuguese],
  ] as const)("can be shown in %s", (locale, messages, flat) => {
    const t = createTranslator({
      locale,
      messages: messages as AbstractIntlMessages,
      onError: (error) => {
        throw error;
      },
    });
    for (const [key, text] of Object.entries(flat)) {
      const values = Object.fromEntries(args(text).map((name) => [name, 2]));
      expect(t(key as never, values as never).trim(), key).not.toBe("");
    }
  });
});
