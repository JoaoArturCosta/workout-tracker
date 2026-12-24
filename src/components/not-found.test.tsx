import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Portuguese } from "@/test/locale";

// Fresh for each test: a page remembers that a new version took over.
let NotFound: typeof import("./not-found").NotFound;
let markAppReplaced: typeof import("@/lib/app-update").markAppReplaced;

const update = vi.fn(async () => undefined);
const reload = vi.fn();

function stubWorker(controller: object | null = {}) {
  const worker = Object.assign(new EventTarget(), {
    controller,
    getRegistration: async () => ({ update }),
  });
  vi.stubGlobal("navigator", { serviceWorker: worker });
  return { takeOver: () => worker.dispatchEvent(new Event("controllerchange")) };
}

describe("NotFound", () => {
  beforeEach(async () => {
    vi.resetModules();
    ({ NotFound } = await import("./not-found"));
    ({ markAppReplaced } = await import("@/lib/app-update"));
    update.mockReset().mockResolvedValue(undefined);
    reload.mockReset();
    sessionStorage.clear();
    vi.spyOn(window.location, "reload").mockImplementation(reload);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("looks for a new version, and reloads when one takes over", async () => {
    const { takeOver } = stubWorker();
    render(<NotFound />, { wrapper: Portuguese });
    expect(screen.getByText("Não foi possível encontrar esta página.")).toBeVisible();
    await waitFor(() => expect(update).toHaveBeenCalledOnce());
    expect(reload).not.toHaveBeenCalled();
    takeOver();
    expect(reload).toHaveBeenCalledOnce();
  });

  it("reloads at once when a new version took over before", () => {
    stubWorker();
    markAppReplaced();
    render(<NotFound />, { wrapper: Portuguese });
    expect(reload).toHaveBeenCalledOnce();
  });

  it("reloads this version once in a tab, however often another takes over", () => {
    const { takeOver } = stubWorker();
    render(<NotFound />, { wrapper: Portuguese }).unmount();
    render(<NotFound />, { wrapper: Portuguese });
    takeOver();
    takeOver();
    render(<NotFound />, { wrapper: Portuguese });
    takeOver();
    markAppReplaced();
    render(<NotFound />, { wrapper: Portuguese });
    expect(reload).toHaveBeenCalledOnce();
  });

  it("does not reload another page after it is gone", () => {
    const { takeOver } = stubWorker();
    render(<NotFound />, { wrapper: Portuguese }).unmount();
    takeOver();
    expect(reload).not.toHaveBeenCalled();
  });

  it("does not take a first install for a new version", () => {
    const { takeOver } = stubWorker(null);
    render(<NotFound />, { wrapper: Portuguese });
    takeOver();
    expect(update).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it("stays when it cannot look, or cannot remember the reload", async () => {
    const { takeOver } = stubWorker();
    update.mockRejectedValue(new TypeError("Failed to fetch"));
    vi.stubGlobal("sessionStorage", {
      getItem: () => { throw new Error("blocked"); },
      setItem: () => { throw new Error("blocked"); },
    });
    render(<NotFound />, { wrapper: Portuguese });
    await waitFor(() => expect(update).toHaveBeenCalled());
    takeOver();
    expect(reload).not.toHaveBeenCalled();
  });

  it("shows where there are no service workers", () => {
    vi.stubGlobal("navigator", {});
    render(<NotFound />, { wrapper: Portuguese });
    expect(screen.getByRole("heading", { name: "404" })).toBeVisible();
  });
});
