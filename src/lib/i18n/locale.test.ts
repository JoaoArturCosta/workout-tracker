import { describe, expect, it } from "vitest";

import { matchLocale, toLocale } from "./locale";

describe("toLocale", () => {
  it.each(["en", "pt-PT"])("knows %s", (value) => {
    expect(toLocale(value)).toBe(value);
  });
  it.each(["fr", "pt", "PT-pt", "", null, undefined, 1])("does not know %s", (value) => {
    expect(toLocale(value)).toBeNull();
  });
});

describe("matchLocale", () => {
  it.each([
    [["pt-PT", "en"], "pt-PT"],
    [["pt-BR"], "pt-PT"],
    [["pt"], "pt-PT"],
    [["PT-pt"], "pt-PT"],
    [["en-GB", "pt-PT"], "en"],
    // The first language we have wins, not the first of the device.
    [["fr-FR", "pt-PT", "en"], "pt-PT"],
    [["fr", "de"], "en"],
    // "ptx" is another language.
    [["ptx"], "en"],
    [[], "en"],
  ])("answers %j with %s", (languages, locale) => {
    expect(matchLocale(languages)).toBe(locale);
  });
});
