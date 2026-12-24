import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Marked, render, untranslatedText } from "@/test/locale";
import { AlertSetupCard } from "./alert-setup-card";
import { ForegroundOnlyWarning } from "./foreground-only-warning";

vi.mock("./worker-fingerprint", () => ({
  fingerprintWorker: async () => "worker-v1",
}));

/** A browser with a push subscription left from an earlier setup. */
function stubPush(
  unsubscribe: () => Promise<boolean>,
  { permission = "granted", p256dh = "p256dh" } = {}
) {
  const subscription = (name: string) => ({
    unsubscribe: async () => {
      const removed = await unsubscribe();
      if (removed) current = undefined;
      return removed;
    },
    toJSON: () => ({
      endpoint: `https://push.example/${name}`,
      keys: { p256dh, auth: "auth" },
    }),
  });
  let current: ReturnType<typeof subscription> | undefined =
    subscription("old");
  const pushManager = {
    getSubscription: async () => current ?? null,
    subscribe: async () => (current ??= subscription("new")),
  };
  vi.stubGlobal("PushManager", class {});
  vi.stubGlobal("Notification", { requestPermission: async () => permission });
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: { ready: Promise.resolve({ pushManager }) },
  });
}

describe("Alert setup", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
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

  describe("says why it failed", () => {
    const removed = async () => true;

    async function fail({
      save = async () => ({ subscriptionId: "subscription-1" }),
      test = async () => "Ready",
    }: Partial<{
      save: () => Promise<{ subscriptionId: string }>;
      test: () => Promise<"Ready" | "Failed" | "Expired">;
    }> = {}) {
      render(
        <AlertSetupCard
          state="NeedsSetup"
          publicVapidKey="BPubl1cKey"
          onSaveSubscription={save}
          onRunReadiness={test}
          onSkip={vi.fn()}
        />,
        { wrapper: Marked }
      );
      await userEvent.click(screen.getByRole("button", { name: "⟦Set up alerts⟧" }));
      const alert = await screen.findByRole("alert");
      expect(untranslatedText()).toEqual([]);
      return expect(alert);
    }

    it("without support in the browser", async () => {
      const logged = vi.spyOn(console, "error").mockImplementation(() => {});
      (await fail()).toHaveTextContent("This browser does not support background alerts.");
      expect(logged).not.toHaveBeenCalled();
    });

    it("without permission", async () => {
      stubPush(removed, { permission: "denied" });
      (await fail()).toHaveTextContent("Notification access was not granted.");
    });

    it("with an incomplete subscription", async () => {
      stubPush(removed, { p256dh: "" });
      (await fail()).toHaveTextContent(
        "The browser returned an incomplete push subscription."
      );
    });

    it("when the test alert was not shown in time", async () => {
      stubPush(removed);
      (await fail({ test: async () => "Expired" })).toHaveTextContent(
        "The test alert was not shown within 15 seconds."
      );
    });

    it("when the test alert was not sent", async () => {
      stubPush(removed);
      (await fail({ test: async () => "Failed" })).toHaveTextContent(
        "The test alert could not be sent."
      );
    });

    it("without the text of an error it does not know, which it logs", async () => {
      const logged = vi.spyOn(console, "error").mockImplementation(() => {});
      stubPush(removed);
      const error = new Error("Failed to fetch");
      const save = () => Promise.reject(error);
      (await fail({ save })).toHaveTextContent("Background alert setup failed.");
      expect(logged.mock.calls).toEqual([[error]]);
    });
  });

  it.each(["NeedsInstall", "NeedsSetup", "Ready"] as const)(
    "has no text outside the messages while %s",
    (state) => {
      render(
        <>
          <AlertSetupCard
            state={state}
            publicVapidKey="public-key"
            onSaveSubscription={vi.fn()}
            onRunReadiness={vi.fn()}
            onSkip={vi.fn()}
          />
          <ForegroundOnlyWarning />
        </>,
        { wrapper: Marked }
      );
      expect(untranslatedText()).toEqual([]);
    }
  );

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
