import {
  parse,
  TYPE,
  type MessageFormatElement,
} from "@formatjs/icu-messageformat-parser";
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

const namesIn = (elements: MessageFormatElement[]): string[] =>
  elements.flatMap((element) => {
    if (element.type === TYPE.literal || element.type === TYPE.pound) return [];
    if (element.type === TYPE.tag) return [element.value, ...namesIn(element.children)];
    if (element.type === TYPE.plural || element.type === TYPE.select) {
      const branches = Object.values(element.options);
      return [element.value, ...branches.flatMap(({ value }) => namesIn(value))];
    }
    return [element.value];
  });

/** The names a message asks for, as in "{name}" or "{count, plural, …}". */
const args = (message: string) => [...new Set(namesIn(parse(message)))].sort();

const english = flatten(en);
const portuguese = flatten(pt);

describe("args", () => {
  it("does not take the words of a plural for names", () => {
    expect(args("{count, plural, one {day} other {days}}")).toEqual(["count"]);
  });

  it("finds a name inside a branch", () => {
    expect(args("{count, plural, one {# de {name}} other {#}}")).toEqual(["count", "name"]);
  });
});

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
    // One and two, so that both branches of a plural are shown.
    for (const [key, text] of Object.entries(flat)) {
      for (const count of [1, 2]) {
        const values = Object.fromEntries(args(text).map((name) => [name, count]));
        expect(t(key as never, values as never).trim(), key).not.toBe("");
      }
    }
  });
});
