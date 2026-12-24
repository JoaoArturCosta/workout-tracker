import { act, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { LocaleProvider } from "@/components/locale-provider";
import { PreferencesSync } from "@/components/preferences-sync";
import { toast } from "@/components/ui/toast";
import { renderWithApi } from "@/test/api";
import { breakStorage } from "@/test/storage";
import { useDeviceId } from "./use-device-id";

vi.mock("@/lib/session-client", () => ({
  useSession: () => ({ status: "authenticated", data: { user: { id: "me" } } }),
}));

// The region for screen readers repeats a toast a moment later.
const inToast = { selector: "[data-slot=toast-title]" };

function Device() {
  return <output>{useDeviceId() ?? "none"}</output>;
}

beforeEach(() => {
  toast.dismiss();
  const stored = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
  breakStorage();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("says once that this device's storage does not work, however many ask", async () => {
  renderWithApi(<><Device /><Device /><Device /></>, {});
  expect(await screen.findByText("Unable to use offline storage.", inToast)).toBeVisible();
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  expect(screen.getAllByText("Unable to use offline storage.", inToast)).toHaveLength(1);
  expect(screen.getAllByText("none")).toHaveLength(3);
});

it("says so in the account's language, which a new device learns later", async () => {
  vi.spyOn(navigator, "languages", "get").mockReturnValue(["en-US"]);
  const answer = Promise.withResolvers<object>();
  renderWithApi(
    <><PreferencesSync /><Device /></>,
    {
      "preferences.get": () => answer.promise,
      "preferences.setTimeZone": () => ({}),
    },
    { wrapper: LocaleProvider }
  );
  await screen.findByText("Unable to use offline storage.", inToast);
  answer.resolve({ locale: "pt-PT", timeZone: null });
  expect(
    await screen.findByText("Não foi possível usar o armazenamento deste dispositivo.", inToast)
  ).toBeVisible();
  expect(screen.queryByText("Unable to use offline storage.", inToast)).toBeNull();
});
