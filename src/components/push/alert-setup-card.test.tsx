import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { render } from "@/test/locale";
import { AlertSetupCard } from "./alert-setup-card";
import { ForegroundOnlyWarning } from "./foreground-only-warning";

vi.mock("./worker-fingerprint", () => ({
  fingerprintWorker: async () => "worker-v1",
}));

/** A browser with a push subscription left from an earlier setup. */
function stubPush(unsubscribe: () => Promise<boolean>) {
  const subscription = (name: string) => ({
    unsubscribe: async () => {
      const removed = await unsubscribe();
      if (removed) current = undefined;
      return removed;
    },
    toJSON: () => ({
      endpoint: `https://push.example/${name}`,
      keys: { p256dh: "p256dh", auth: "auth" },
    }),
  });
  let current: ReturnType<typeof subscription> | undefined =
    subscription("old");
  const pushManager = {
    getSubscription: async () => current ?? null,
    subscribe: async () => (current ??= subscription("new")),
  };
  vi.stubGlobal("PushManager", class {});
  vi.stubGlobal("Notification", { requestPermission: async () => "granted" });
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: { ready: Promise.resolve({ pushManager }) },
  });
}

describe("Alert setup", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    Reflect.deleteProperty(navigator, "serviceWorker");
  });

  it.each([
    ["replaces a subscription left from before", async () => true, "new"],
    [
      "goes on with one that cannot be removed",
      () => Promise.reject(new Error("push service unreachable")),
      "old",
    ],
  ])("%s", async (_, unsubscribe, endpoint) => {
    stubPush(unsubscribe);
    const onSaveSubscription = vi
      .fn()
      .mockResolvedValue({ subscriptionId: "subscription-1" });
    render(
      <AlertSetupCard
        state="NeedsSetup"
        publicVapidKey="BPubl1cKey"
        onSaveSubscription={onSaveSubscription}
        onRunReadiness={async () => "Ready"}
        onSkip={vi.fn()}
      />
    );

    await userEvent.click(
      screen.getByRole("button", { name: "Set up alerts" })
    );

    expect(
      await screen.findByText("Background-alert ready")
    ).toBeInTheDocument();
    expect(onSaveSubscription).toHaveBeenCalledWith(
      expect.objectContaining({ endpoint: `https://push.example/${endpoint}` })
    );
  });

  it("can be skipped without blocking the workout", async () => {
    const user = userEvent.setup();
    const onSkip = vi.fn();
    render(
      <AlertSetupCard
        state="NeedsSetup"
        publicVapidKey="public-key"
        onSaveSubscription={vi.fn()}
        onRunReadiness={vi.fn()}
        onSkip={onSkip}
      />
    );

    await user.click(screen.getByRole("button", { name: "Skip for now" }));

    expect(onSkip).toHaveBeenCalledOnce();
    expect(screen.getByRole("alert")).toHaveTextContent(
      /Keep this app open for rest alerts/i
    );
  });

  it("shows the durable ready state", () => {
    render(
      <AlertSetupCard
        state="Ready"
        publicVapidKey="public-key"
        onSaveSubscription={vi.fn()}
        onRunReadiness={vi.fn()}
        onSkip={vi.fn()}
      />
    );

    expect(screen.getByText("Background-alert ready")).toBeInTheDocument();
  });
});

describe("Foreground-only warning", () => {
  it("gives one fixed keep-open warning", () => {
    render(<ForegroundOnlyWarning />);

    expect(
      screen.getByText(/Keep this app open for rest alerts/i)
    ).toBeInTheDocument();
  });
});
