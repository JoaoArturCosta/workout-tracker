import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useTranslations } from "use-intl";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { toast } from "@/components/ui/toast";
import type { Preferences } from "@/server/api/routers/preferences";
import { renderWithApi, type Handlers } from "@/test/api";
import { AccountMenu } from "./account-menu";
import { LocaleProvider } from "./locale-provider";
import { PreferencesSync } from "./preferences-sync";

const session = vi.hoisted(() => ({ status: "authenticated" }));
vi.mock("@/lib/session-client", () => ({
  useSession: () => ({
    status: session.status,
    data: { user: { id: "me", name: "Vera" } },
  }),
}));
vi.mock("@/hooks/use-device-id", () => ({ useDeviceId: () => "device" }));

const stored = new Map<string, string>();
let deviceZone: string;

beforeEach(() => {
  stored.clear();
  session.status = "authenticated";
  deviceZone = "Europe/Lisbon";
  toast.dismiss();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  });
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  vi.spyOn(navigator, "languages", "get").mockReturnValue(["en-US"]);
  const { resolvedOptions } = Intl.DateTimeFormat.prototype;
  vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockImplementation(
    function (this: Intl.DateTimeFormat) {
      return { ...resolvedOptions.call(this), timeZone: deviceZone };
    }
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const account = (values: Partial<Preferences> = {}): Preferences => ({
  locale: null,
  timeZone: "Europe/Lisbon",
  ...values,
});

function Label() {
  return <h1>{useTranslations("nav")("sessions")}</h1>;
}

function open(handlers: Handlers) {
  const { request, queryClient } = renderWithApi(
    <>
      <PreferencesSync />
      <Label />
      <AccountMenu />
    </>,
    handlers,
    { wrapper: LocaleProvider }
  );
  return {
    queryClient,
    sent: (path: string) =>
      request.mock.calls.filter(([asked]) => asked === path).map(([, input]) => input),
  };
}

const heading = (name: string) => screen.findByRole("heading", { name });

async function openMenu() {
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: /^(Account|Conta)$/ }));
  await screen.findByRole("menu");
  return user;
}

async function pick(name: string) {
  const user = await openMenu();
  await user.click(await screen.findByRole("menuitemradio", { name }));
}

function pickInAnotherTab(locale: string) {
  stored.set("locale", locale);
  act(() => void window.dispatchEvent(new StorageEvent("storage", { key: "locale" })));
}

/** The app returns to the front, and anything it sends is answered. */
const comeBack = () =>
  act(async () => {
    fireEvent(document, new Event("visibilitychange"));
    await new Promise((done) => setTimeout(done, 20));
  });

/** An answer to send by hand. Wait for the page to have taken it in. */
function later<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  const settle = (value: T) =>
    act(async () => {
      resolve(value);
      await new Promise((done) => setTimeout(done, 20));
    });
  return { promise, settle };
}

it("shows the account's language and keeps it on this device", async () => {
  open({ "preferences.get": () => account({ locale: "pt-PT" }) });
  expect(await heading("Treinos")).toBeVisible();
  expect(stored.get("locale")).toBe("pt-PT");
});

it("follows the device again when the account has no language", async () => {
  stored.set("locale", "pt-PT");
  open({ "preferences.get": () => account() });
  expect(await heading("Sessions")).toBeVisible();
  expect(stored.has("locale")).toBe(false);
});

it("asks nothing while signed out", async () => {
  session.status = "unauthenticated";
  stored.set("locale", "pt-PT");
  const { sent } = open({});
  await act(async () => {});
  expect(sent("preferences.get")).toEqual([]);
  expect(await heading("Treinos")).toBeVisible();
});

it("checks the language on screen, and names each in its own language", async () => {
  open({ "preferences.get": () => account() });
  await openMenu();
  expect(await screen.findByRole("group", { name: "Language" })).toBeVisible();
  const english = screen.getByRole("menuitemradio", { name: "English" });
  const portuguese = screen.getByRole("menuitemradio", { name: "Português" });
  expect(english).toBeChecked();
  expect(portuguese).not.toBeChecked();
  expect(screen.getByText("English")).toHaveAttribute("lang", "en");
  expect(screen.getByText("Português")).toHaveAttribute("lang", "pt-PT");
});

it("stores a picked language and shows it", async () => {
  const { sent } = open({
    "preferences.get": () => account(),
    "preferences.setLocale": () => account({ locale: "pt-PT" }),
  });
  await pick("Português");
  expect(await heading("Treinos")).toBeVisible();
  expect(sent("preferences.setLocale")).toEqual([{ locale: "pt-PT" }]);
  expect(stored.get("locale")).toBe("pt-PT");
});

it("sends nothing for the language already on screen", async () => {
  const { sent } = open({ "preferences.get": () => account() });
  await pick("English");
  expect(sent("preferences.setLocale")).toEqual([]);
});

it("keeps the language and says so when storing it failed", async () => {
  const { sent } = open({
    "preferences.get": () => account({ locale: "pt-PT" }),
    "preferences.setLocale": () => {
      throw new Error("connection refused");
    },
  });
  await heading("Treinos");
  await pick("English");
  expect(await screen.findByText(/^Não foi possível mudar o idioma/)).toBeVisible();
  expect(screen.queryByText(/connection refused/)).toBeNull();
  expect(await heading("Treinos")).toBeVisible();
  expect(stored.get("locale")).toBe("pt-PT");
  // Picking stopped any read on its way, so it is asked again.
  await waitFor(() => expect(sent("preferences.get")).toHaveLength(2));
});

it("does not let a read from before the pick undo it", async () => {
  const read = later<Preferences>();
  open({
    "preferences.get": () => read.promise,
    "preferences.setLocale": () => account({ locale: "pt-PT" }),
  });
  await pick("Português");
  await heading("Treinos");
  await read.settle(account({ locale: "en" }));
  expect(await heading("Treinos")).toBeVisible();
  expect(stored.get("locale")).toBe("pt-PT");
});

it("does not let a read that began during the pick undo it", async () => {
  const saved = later<Preferences>();
  const read = later<Preferences>();
  let reads = 0;
  const { queryClient } = open({
    "preferences.get": () => (reads++ === 0 ? account() : read.promise),
    "preferences.setLocale": () => saved.promise,
  });
  await heading("Sessions");
  await pick("Português");
  act(() => void queryClient.invalidateQueries());
  await waitFor(() => expect(reads).toBe(2));
  await saved.settle(account({ locale: "pt-PT" }));
  await heading("Treinos");
  await read.settle(account({ locale: "en" }));
  expect(await heading("Treinos")).toBeVisible();
});

it("can go back to the account's language after another tab changed it", async () => {
  open({
    "preferences.get": () => account({ locale: "en" }),
    "preferences.setLocale": () => account({ locale: "en" }),
  });
  await waitFor(() => expect(stored.get("locale")).toBe("en"));
  pickInAnotherTab("pt-PT");
  await heading("Treinos");
  await pick("English");
  expect(await heading("Sessions")).toBeVisible();
});

it("does not let a read from before a pick in another tab undo it", async () => {
  const read = later<Preferences>();
  let reads = 0;
  open({
    "preferences.get": () => (reads++ === 0 ? read.promise : account({ locale: "pt-PT" })),
  });
  await waitFor(() => expect(reads).toBe(1));
  pickInAnotherTab("pt-PT");
  await heading("Treinos");
  await read.settle(account({ locale: "en" }));
  expect(await heading("Treinos")).toBeVisible();
  expect(stored.get("locale")).toBe("pt-PT");
  // The read was stopped, so the account is asked again.
  expect(reads).toBe(2);
});

it("takes one pick at a time", async () => {
  const saved = later<Preferences>();
  open({
    "preferences.get": () => account(),
    "preferences.setLocale": () => saved.promise,
  });
  await pick("Português");
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  await openMenu();
  for (const item of await screen.findAllByRole("menuitemradio")) {
    expect(item).toHaveAttribute("aria-disabled", "true");
  }
  await saved.settle(account({ locale: "pt-PT" }));
  for (const item of screen.getAllByRole("menuitemradio")) {
    expect(item).not.toHaveAttribute("aria-disabled", "true");
  }
});

it("sends the device's time zone once when the account has another", async () => {
  const { sent } = open({
    "preferences.get": () => account({ timeZone: "Atlantic/Azores" }),
    "preferences.setTimeZone": () => account(),
  });
  await waitFor(() =>
    expect(sent("preferences.setTimeZone")).toEqual([{ timeZone: "Europe/Lisbon" }])
  );
  fireEvent(document, new Event("visibilitychange"));
  await act(async () => {});
  expect(sent("preferences.setTimeZone")).toHaveLength(1);
});

it("does not send a time zone that the account already has", async () => {
  const { sent } = open({ "preferences.get": () => account({ locale: "pt-PT" }) });
  await heading("Treinos");
  expect(sent("preferences.setTimeZone")).toEqual([]);
});

it("looks at the time zone again when the app comes back", async () => {
  const { sent } = open({
    "preferences.get": () => account({ locale: "pt-PT" }),
    "preferences.setTimeZone": () => account(),
  });
  await heading("Treinos");
  deviceZone = "Atlantic/Madeira";
  fireEvent(document, new Event("visibilitychange"));
  await waitFor(() =>
    expect(sent("preferences.setTimeZone")).toEqual([{ timeZone: "Atlantic/Madeira" }])
  );
});

it("says nothing when the time zone could not be stored", async () => {
  const { sent } = open({
    "preferences.get": () => account({ timeZone: null }),
    "preferences.setTimeZone": () => {
      throw new Error("connection refused");
    },
  });
  await waitFor(() => expect(sent("preferences.setTimeZone")).toHaveLength(1));
  await act(async () => {});
  expect(screen.queryByText(/connection refused/)).toBeNull();
});

it("sends the time zone again on the next return when storing it failed", async () => {
  let refuse = true;
  const { sent } = open({
    "preferences.get": () => account({ timeZone: null }),
    "preferences.setTimeZone": () => {
      if (refuse) throw new Error("connection refused");
      return account();
    },
  });
  await waitFor(() => expect(sent("preferences.setTimeZone")).toHaveLength(1));
  await comeBack();
  expect(sent("preferences.setTimeZone")).toHaveLength(2);
  refuse = false;
  await comeBack();
  expect(sent("preferences.setTimeZone")).toHaveLength(3);
  await comeBack();
  expect(sent("preferences.setTimeZone")).toHaveLength(3);
});

it("sends the first time zone again when storing the way back to it failed", async () => {
  let refuse = false;
  const { sent } = open({
    "preferences.get": () => account({ locale: "pt-PT" }),
    "preferences.setTimeZone": () => {
      if (refuse) throw new Error("connection refused");
      return account();
    },
  });
  await heading("Treinos");
  deviceZone = "Atlantic/Madeira";
  await comeBack();
  refuse = true;
  deviceZone = "Europe/Lisbon";
  await comeBack();
  refuse = false;
  await comeBack();
  expect(sent("preferences.setTimeZone")).toEqual([
    { timeZone: "Atlantic/Madeira" },
    { timeZone: "Europe/Lisbon" },
    { timeZone: "Europe/Lisbon" },
  ]);
});
