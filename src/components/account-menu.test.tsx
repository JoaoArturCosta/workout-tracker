import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";

import { toast } from "@/components/ui/toast";
import { listUnsyncedWorkouts } from "@/lib/offline-workouts/store";
import { signOut } from "@/lib/session-client";
import { renderWithApi } from "@/test/api";
import { Marked, untranslatedText } from "@/test/locale";
import { AccountMenu } from "./account-menu";

vi.mock("@/lib/session-client", () => ({
  signOut: vi.fn(async () => true),
  useSession: () => ({ status: "authenticated", data: { user: { id: "me", name: "Vera" } } }),
}));
const navigate = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => navigate }));
vi.mock("@/hooks/use-device-id", () => ({ useDeviceId: () => "device" }));
vi.mock("@/lib/offline-workouts/store", () => ({ listUnsyncedWorkouts: vi.fn(async () => []) }));

beforeEach(() => {
  vi.clearAllMocks();
  toast.dismiss();
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
});

async function choose(name: string, handlers = {}) {
  const user = userEvent.setup();
  renderWithApi(<AccountMenu />, handlers);
  await user.click(screen.getByRole("button", { name: "Account" }));
  await user.click(await screen.findByRole("menuitem", { name }));
  return user;
}

it("offers alert setup", async () => {
  await choose("Rest alerts", {
    "device.pushStatus": () => ({
      subscriptionId: null,
      installed: false,
      backgroundAlertReady: false,
      publicVapidKey: "key",
    }),
  });
  expect(await screen.findByText("Get rest-finished alerts")).toBeVisible();
});

it("leads to the page that deletes the account", async () => {
  await choose("Delete account");
  expect(navigate).toHaveBeenCalledWith({ to: "/delete-account" });
});

it("signs out at once when everything is synced", async () => {
  await choose("Sign out");
  await waitFor(() => expect(signOut).toHaveBeenCalledOnce());
});

it("asks first when changes are not synced", async () => {
  vi.mocked(listUnsyncedWorkouts).mockResolvedValue([{ sessionId: "s", name: "Push" }]);
  const user = await choose("Sign out");
  expect(await screen.findByText("Sign out with unsynced changes?")).toBeVisible();
  expect(signOut).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Sign out" }));
  await waitFor(() => expect(signOut).toHaveBeenCalledOnce());
});

it("says so when signing out failed", async () => {
  vi.mocked(listUnsyncedWorkouts).mockResolvedValue([]);
  vi.mocked(signOut).mockResolvedValue(false);
  await choose("Sign out");
  expect(await screen.findByText(/Could not sign out/)).toBeVisible();
});

it("has no text outside the messages", async () => {
  const user = userEvent.setup();
  vi.mocked(listUnsyncedWorkouts).mockResolvedValue([{ sessionId: "s", name: "Push" }]);
  vi.mocked(signOut).mockResolvedValue(false);
  renderWithApi(<AccountMenu />, {}, { wrapper: Marked });
  await user.click(screen.getByRole("button", { name: "⟦Account⟧" }));
  await user.click(await screen.findByRole("menuitem", { name: "⟦Sign out⟧" }));
  expect(await screen.findByText("⟦Sign out with unsynced changes?⟧")).toBeVisible();
  expect(untranslatedText(["Vera", "English", "Português"])).toEqual([]);
  await user.click(screen.getByRole("button", { name: "⟦Sign out⟧" }));
  expect(await screen.findByText(/^⟦Could not sign out/)).toBeVisible();
  expect(untranslatedText(["Vera", "English", "Português"])).toEqual([]);
});
