import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useTranslations } from "use-intl";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { Preferences } from "@/server/api/routers/preferences";
import { renderWithApi, type Handlers } from "@/test/api";
import { LanguageSwitch } from "./language-switch";
import { LocaleProvider } from "./locale-provider";
import { PreferencesSync } from "./preferences-sync";

const session = vi.hoisted(() => ({ status: "" }));
vi.mock("@/lib/session-client", () => ({ useSession: () => session }));

const stored = new Map<string, string>();
beforeEach(() => {
  stored.clear();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  });
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  vi.spyOn(navigator, "languages", "get").mockReturnValue(["en-US"]);
});
afterEach(() => {
  window.history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const { timeZone } = Intl.DateTimeFormat().resolvedOptions();
const account = (locale: Preferences["locale"]) => (): Preferences => ({ locale, timeZone });

function Label() {
  return <h1>{useTranslations("nav")("sessions")}</h1>;
}
const heading = (name: string) => screen.findByRole("heading", { name });

function open(address: string, status: string, handlers: Handlers) {
  window.history.replaceState({ key: "kept" }, "", address);
  session.status = status;
  return renderWithApi(
    <>
      <PreferencesSync />
      <Label />
      <LanguageSwitch />
    </>,
    handlers,
    { wrapper: LocaleProvider }
  );
}
const address = () => window.location.pathname + window.location.search;

it("keeps a pick made while signed out in the address, also on a reload", async () => {
  const { unmount } = open("/invite/token?a=1", "unauthenticated", {});
  await userEvent.click(screen.getByRole("button", { name: "Português" }));
  expect(await heading("Treinos")).toBeVisible();
  expect(screen.getByRole("button", { name: "Português" })).toHaveAttribute(
    "aria-pressed",
    "true"
  );
  expect(address()).toBe("/invite/token?a=1&lang=pt-PT");
  // The stored language is the copy of an account's, and nobody is signed in.
  expect(stored.has("locale")).toBe(false);
  // The router keeps its own data there.
  expect(window.history.state).toEqual({ key: "kept" });

  unmount();
  open(address(), "unauthenticated", {});
  expect(await heading("Treinos")).toBeVisible();
});

it("gives the pick to an account without a language, and clears the address", async () => {
  const { request } = open("/invite/token?lang=pt-PT", "authenticated", {
    "preferences.get": account(null),
    "preferences.setLocale": account("pt-PT"),
  });
  await waitFor(() => expect(address()).toBe("/invite/token"));
  expect(request).toHaveBeenCalledWith("preferences.setLocale", { locale: "pt-PT" });
  expect(await heading("Treinos")).toBeVisible();
  expect(stored.get("locale")).toBe("pt-PT");
});

it("lets the language of an account win, and stores nothing", async () => {
  const { request } = open("/invite/token?lang=pt-PT", "authenticated", {
    "preferences.get": account("en"),
  });
  expect(await heading("Sessions")).toBeVisible();
  expect(address()).toBe("/invite/token");
  expect(request).not.toHaveBeenCalledWith("preferences.setLocale", expect.anything());
});

it("keeps showing the pick when it could not be stored, and tries again later", async () => {
  const { request } = open("/invite/token?lang=pt-PT", "authenticated", {
    "preferences.get": account(null),
    "preferences.setLocale": () => {
      throw new Error("down");
    },
  });
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith("preferences.setLocale", { locale: "pt-PT" })
  );
  await new Promise((done) => setTimeout(done, 20));
  expect(await heading("Treinos")).toBeVisible();
  expect(address()).toBe("/invite/token?lang=pt-PT");
});

it("ignores a language that the app does not have", async () => {
  open("/invite/token?lang=fr", "unauthenticated", {});
  expect(await heading("Sessions")).toBeVisible();
});
