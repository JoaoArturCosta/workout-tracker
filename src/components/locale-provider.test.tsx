import { act, render, screen } from "@testing-library/react";
import { useTranslations } from "use-intl";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { LocaleProvider, useLocaleChoice } from "./locale-provider";

const stored = new Map<string, string>();
beforeEach(() => {
  stored.clear();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  });
  vi.spyOn(navigator, "languages", "get").mockReturnValue(["en-US"]);
  document.documentElement.lang = "en";
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

let adopt: ReturnType<typeof useLocaleChoice>["adopt"];
function Probe() {
  ({ adopt } = useLocaleChoice());
  return <p>{useTranslations("nav")("sessions")}</p>;
}
const open = () => render(<LocaleProvider><Probe /></LocaleProvider>);

function expectPortuguese() {
  expect(screen.getByText("Treinos")).toBeVisible();
  expect(document.documentElement.lang).toBe("pt-PT");
}
function expectEnglish() {
  expect(screen.getByText("Sessions")).toBeVisible();
  expect(document.documentElement.lang).toBe("en");
}

it("follows the device when nothing is stored", () => {
  vi.spyOn(navigator, "languages", "get").mockReturnValue(["pt-BR", "en"]);
  open();
  expectPortuguese();
});

it("prefers the stored language to the device's", () => {
  stored.set("locale", "pt-PT");
  open();
  expectPortuguese();
});

it("ignores a stored language that it does not have", () => {
  stored.set("locale", "fr");
  open();
  expectEnglish();
});

it("keeps an adopted language on this device", () => {
  open();
  act(() => adopt("pt-PT"));
  expectPortuguese();
  expect(stored.get("locale")).toBe("pt-PT");
});

it("follows the device again when there is no language to adopt", () => {
  stored.set("locale", "pt-PT");
  open();
  act(() => adopt(null));
  expectEnglish();
  expect(stored.has("locale")).toBe(false);
});

it("follows a language adopted in another tab", () => {
  open();
  stored.set("locale", "pt-PT");
  act(() => void window.dispatchEvent(new StorageEvent("storage", { key: "locale" })));
  expectPortuguese();
});

it("works while storage is blocked", () => {
  const blocked = () => {
    throw new Error("blocked");
  };
  vi.stubGlobal("localStorage", { getItem: blocked, setItem: blocked, removeItem: blocked });
  open();
  expectEnglish();
  act(() => adopt("pt-PT"));
  expectPortuguese();
});
