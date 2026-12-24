import { render, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ServiceWorkerRegistration } from "./service-worker-registration";

const markAppReplaced = vi.hoisted(() => vi.fn());
vi.mock("@/lib/app-update", () => ({
  deleteLegacyCaches: vi.fn(async () => undefined),
  markAppReplaced,
}));

function stubWorker(controller: object | null) {
  const update = vi.fn().mockResolvedValue(undefined);
  const worker = Object.assign(new EventTarget(), {
    controller,
    register: vi.fn().mockResolvedValue({ update }),
    ready: Promise.resolve(),
  });
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: worker,
  });
  return { worker, update };
}

describe("ServiceWorkerRegistration", () => {
  beforeEach(() => markAppReplaced.mockClear());

  it("registers the root service worker, in production only", async () => {
    const { worker } = stubWorker(null);
    render(<ServiceWorkerRegistration />);
    expect(worker.register).not.toHaveBeenCalled();
    render(<ServiceWorkerRegistration enabled />);
    expect(worker.register).toHaveBeenCalledWith("/sw.js", { scope: "/" });
  });

  it("looks for a new version when the app is shown again", async () => {
    const { update } = stubWorker(null);
    render(<ServiceWorkerRegistration enabled />);
    await waitFor(() => {
      document.dispatchEvent(new Event("visibilitychange"));
      expect(update).toHaveBeenCalled();
    });
  });

  it("knows a takeover from the first install", () => {
    const { worker } = stubWorker(null);
    render(<ServiceWorkerRegistration enabled />);
    worker.dispatchEvent(new Event("controllerchange"));
    expect(markAppReplaced).not.toHaveBeenCalled();
    worker.dispatchEvent(new Event("controllerchange"));
    expect(markAppReplaced).toHaveBeenCalledOnce();
  });
});
