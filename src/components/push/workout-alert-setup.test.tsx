import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";

import { renderWithApi } from "@/test/api";
import { WorkoutAlertSetup } from "./workout-alert-setup";

vi.mock("./worker-fingerprint", () => ({ fingerprintWorker: async () => "worker-v1" }));

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "serviceWorker");
});

it("reports a failure of the server only in the card, not in a toast too", async () => {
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
