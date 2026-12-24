import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";

import { renderWithApi, type Handlers } from "@/test/api";
import { Marked, untranslatedText } from "@/test/locale";
import { WorkoutAlertSetup } from "./workout-alert-setup";

vi.mock("./worker-fingerprint", () => ({ fingerprintWorker: async () => "worker-v1" }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, "serviceWorker");
});

it("reports a failure of the server only in the card, not in a toast too", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  vi.stubGlobal("PushManager", class {});
  vi.stubGlobal("Notification", { requestPermission: async () => "granted" });
  const subscription = {
    toJSON: () => ({ endpoint: "https://push.example/1", keys: { p256dh: "p", auth: "a" } }),
  };
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: {
      ready: Promise.resolve({
        pushManager: { getSubscription: async () => null, subscribe: async () => subscription },
      }),
    },
  });
  const { queryClient, request } = renderWithApi(
    <WorkoutAlertSetup deviceId="device" onSkip={vi.fn()} />,
    {
      "device.pushStatus": () => ({
        subscriptionId: null,
        installed: true,
        backgroundAlertReady: false,
        publicVapidKey: "BPubl1cKey",
      }),
      "device.register": () => {
        throw new Error("Failed query: insert …");
      },
    }
  );
  // As in the app, which shows the error of any mutation without its own handler.
  const toastAnyError = vi.fn();
  queryClient.setDefaultOptions({ mutations: { onError: toastAnyError } });

  await userEvent.click(await screen.findByRole("button", { name: "Set up alerts" }));

  expect(await screen.findByText("Background alert setup failed.")).toBeVisible();
  expect(request).toHaveBeenCalledWith("device.register", { deviceId: "device" });
  expect(toastAnyError).not.toHaveBeenCalled();
});

/** A device that is set up, whose browser holds a push subscription or lost it. */
function openReady(subscribed: boolean, handlers: Handlers) {
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  vi.stubGlobal("Notification", { permission: "granted" });
  const subscription = {
    toJSON: () => ({ endpoint: "https://push.example/2", keys: { p256dh: "p", auth: "a" } }),
  };
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: {
      getRegistration: async () => ({
        pushManager: { getSubscription: async () => (subscribed ? subscription : null) },
      }),
    },
  });
  const { request } = renderWithApi(
    <WorkoutAlertSetup deviceId="device" onSkip={vi.fn()} />,
    {
      "device.pushStatus": () => ({
        subscriptionId: "subscription-1",
        installed: true,
        backgroundAlertReady: true,
        publicVapidKey: "BPubl1cKey",
      }),
      ...handlers,
    },
    { wrapper: Marked }
  );
  return { request, logged };
}

const NOT_UPDATED = /^⟦Could not update the alerts on this device/;

const refuse = () => {
  throw new Error("Failed query: update …");
};

it.each([
  ["a new subscription", true, "device.replacePushSubscription"],
  ["that the subscription is gone", false, "device.unsubscribePush"],
])("says so beside the ready card when it cannot save %s", async (_, subscribed, path) => {
  const { request, logged } = openReady(subscribed, { [path]: refuse });

  expect(await screen.findByText(NOT_UPDATED)).toBeVisible();
  expect(screen.getByText("⟦Background-alert ready⟧")).toBeVisible();
  expect(untranslatedText()).toEqual([]);
  expect(request).toHaveBeenCalledWith(path, expect.anything());
  expect(logged.mock.calls).toEqual([
    [expect.objectContaining({ message: "Failed query: update …" })],
  ]);
});

it("shows only the ready card when the subscription was saved", async () => {
  const { request, logged } = openReady(true, {
    "device.replacePushSubscription": () => ({
      subscriptionId: "subscription-1",
      backgroundAlertReady: true,
    }),
  });
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith("device.replacePushSubscription", expect.anything())
  );
  await act(async () => {});
  expect(screen.getByText("⟦Background-alert ready⟧")).toBeVisible();
  expect(screen.queryByText(NOT_UPDATED)).toBeNull();
  expect(logged).not.toHaveBeenCalled();
});
