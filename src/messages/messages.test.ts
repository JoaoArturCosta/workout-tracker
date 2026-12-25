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

/** One way through the branches of a message, and the arguments it shows. */
type Way = { branches: Record<string, string>; shown: string[] };

const join = (ways: Way[], next: Way[]) =>
  ways.flatMap((way) =>
    next.map(({ branches, shown }) => ({
      branches: { ...way.branches, ...branches },
      shown: [...way.shown, ...shown],
    }))
  );

/** `counted` is the argument that # stands for. */
const waysThrough = (elements: MessageFormatElement[], counted = "#"): Way[] =>
  elements
    .map((element): Way[] => {
      switch (element.type) {
        case TYPE.literal:
          return [{ branches: {}, shown: [] }];
        case TYPE.pound:
          return [{ branches: {}, shown: [counted] }];
        case TYPE.tag:
          return waysThrough(element.children, counted);
        case TYPE.select:
        case TYPE.plural: {
          const inside = element.type === TYPE.plural ? element.value : counted;
          return Object.entries(element.options).flatMap(([branch, { value }]) =>
            join([{ branches: { [element.value]: branch }, shown: [] }], waysThrough(value, inside))
          );
        }
        default:
          return [{ branches: {}, shown: [element.value] }];
      }
    })
    .reduce(join, [{ branches: {}, shown: [] }]);

/**
 * The ways through `message` that do not show what `other` shows for the same
 * values. A language may have a plural where the other needs none.
 */
const differences = (message: string, other: string) => {
  const others = waysThrough(parse(other));
  const values = ({ shown }: Way) => [...new Set(shown)].sort().join();
  return waysThrough(parse(message))
    .filter((way) => {
      const same = others.filter(({ branches }) =>
        Object.entries(branches).every(
          ([name, branch]) => (way.branches[name] ?? branch) === branch
        )
      );
      return same.length === 0 || same.some((match) => values(match) !== values(way));
    })
    .map(({ branches }) => branches);
};

/** The words that a message brings itself, in every branch. */
const wordsOf = (elements: MessageFormatElement[]): string[] =>
  elements.flatMap((element) => {
    if (element.type === TYPE.literal) return element.value.match(/\p{L}+/gu) ?? [];
    if (element.type === TYPE.tag) return wordsOf(element.children);
    if (element.type === TYPE.plural || element.type === TYPE.select) {
      return Object.values(element.options).flatMap(({ value }) => wordsOf(value));
    }
    return [];
  });

/** Words that are the same in Portuguese. */
const SHARED_WORDS = ["Cardio", "Check", "Feedback", "L", "RPE", "cm", "core", "g", "h", "ins", "kcal", "kg", "min", "reps", "Stress"];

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

describe("differences", () => {
  const rpe = "{load} kg{rpe, select, none {} other { · RPE {rpe}}}";

  it("finds a value that moved to another branch", () => {
    expect(differences(rpe, rpe)).toEqual([]);
    expect(differences(rpe, "{load} kg{rpe, select, none { · {rpe}} other {}}")).toEqual([
      { rpe: "none" },
      { rpe: "other" },
    ]);
    expect(differences(rpe, "{load} kg{rpe, select, nome {} other { · RPE {rpe}}}")).toEqual([
      { rpe: "none" },
    ]);
  });

  it("accepts a plural that the other language does not need", () => {
    const portuguese = "{count, plural, one {# alteração} other {# alterações}}";
    expect(differences(portuguese, "{count} pending")).toEqual([]);
    expect(differences("{count} pending", portuguese)).toEqual([]);
    expect(differences("{count, plural, one {uma} other {#}}", "{count} pending")).toEqual([
      { count: "one" },
    ]);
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

  it("shows the same values in the same branches in every language", () => {
    const wrong = Object.keys(english).filter(
      (key) =>
        differences(english[key], portuguese[key]).length > 0 ||
        differences(portuguese[key], english[key]).length > 0
    );
    expect(wrong).toEqual([]);
  });

  it.each([["en", english], ["pt-PT", portuguese]])("has each plural in its own branch in %s", (_locale, messages) => {
    // In both languages the plural of a sentence here is the longer one.
    const swapped = Object.keys(messages).filter((key) =>
      parse(messages[key]).some(
        (element) =>
          element.type === TYPE.plural &&
          wordsOf(element.options.one.value).join("").length >=
            wordsOf(element.options.other.value).join("").length
      )
    );
    expect(swapped).toEqual([]);
  });

  it("holds no English in the Portuguese file", () => {
    const untranslated = Object.keys(english).filter(
      (key) =>
        portuguese[key] === english[key] &&
        !wordsOf(parse(english[key])).every((word) => SHARED_WORDS.includes(word))
    );
    expect(untranslated).toEqual([]);
  });

  it.each([["en", en], ["pt-PT", pt]])("ends every failure with a full stop in %s", (_locale, messages) => {
    expect(Object.values(messages.failure).filter((text) => !text.endsWith("."))).toEqual([]);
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
