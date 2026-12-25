import { act, cleanup, render, screen } from "@testing-library/react";
import { useLayoutEffect, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Portuguese } from "@/test/locale";

// Fresh for each test: a page remembers that a new version took over.
let NotFound: typeof import("./not-found").NotFound;
let markAppReplaced: typeof import("@/lib/app-update").markAppReplaced;
let holdReload: typeof import("@/lib/app-update").holdReload;

const update = vi.fn(async () => undefined);
const reload = vi.fn();
const TIME_LIMIT_MS = 30_000;

/** `found` is what the browser knows once it has looked for a new version. */
function stubWorker(
  controller: object | null = {},
  found: { installing?: object; waiting?: object; active?: object } = {},
  onLine = true
) {
  const worker = Object.assign(new EventTarget(), {
    controller,
    getRegistration: async () => ({ active: controller, ...found, update }),
  });
  vi.stubGlobal("navigator", { serviceWorker: worker, onLine });
  return { worker, takeOver: () => worker.dispatchEvent(new Event("controllerchange")) };
}

const newVersion = () => Object.assign(new EventTarget(), { state: "installing" });
const open = () => render(<NotFound />, { wrapper: Portuguese });
const unknown = () => screen.queryByText("Não foi possível encontrar esta página.");
const loading = () => screen.queryByText("Workout Tracker");
/** Long enough for the browser to have looked. */
const look = () =>
  act(async () => {
    await vi.waitFor(() => expect(update).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

describe("NotFound", () => {
  beforeEach(async () => {
    vi.resetModules();
    ({ NotFound } = await import("./not-found"));
    ({ markAppReplaced, holdReload } = await import("@/lib/app-update"));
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
    const { takeOver } = stubWorker({}, { installing: newVersion() });
    open();
    expect(unknown()).toBeNull();
    await look();
    expect(update).toHaveBeenCalledOnce();
    expect(loading()).toBeVisible();
    expect(unknown()).toBeNull();
    expect(reload).not.toHaveBeenCalled();
    takeOver();
    expect(reload).toHaveBeenCalledOnce();
    expect(unknown()).toBeNull();
  });

  it.each([
    ["installed, but not in charge yet", { waiting: newVersion() }],
    ["about to take charge of this tab", { active: newVersion() }],
  ])("waits for a new version that is %s", async (_state, found) => {
    stubWorker({}, found);
    open();
    await look();
    expect(loading()).toBeVisible();
  });

  it("says that the page is unknown when there is no new version", async () => {
    stubWorker();
    open();
    expect(loading()).toBeVisible();
    await look();
    expect(unknown()).toBeVisible();
    expect(loading()).toBeNull();
  });

  it("says so when the new version fails to install", async () => {
    const installing = newVersion();
    stubWorker({}, { installing });
    open();
    await look();
    installing.state = "installed";
    act(() => void installing.dispatchEvent(new Event("statechange")));
    expect(loading()).toBeVisible();
    installing.state = "redundant";
    act(() => void installing.dispatchEvent(new Event("statechange")));
    expect(unknown()).toBeVisible();
  });

  it("says so when the new version takes too long, and still reloads into it", async () => {
    vi.useFakeTimers();
    try {
      const { takeOver } = stubWorker({}, { installing: newVersion() });
      open();
      await act(() => vi.advanceTimersByTimeAsync(TIME_LIMIT_MS - 1));
      expect(loading()).toBeVisible();
      await act(() => vi.advanceTimersByTimeAsync(1));
      expect(unknown()).toBeVisible();
      takeOver();
      expect(reload).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it("says so at once without a connection", () => {
    stubWorker({}, {}, false);
    open();
    expect(unknown()).toBeVisible();
    expect(screen.getByRole("alert")).toBe(unknown());
    expect(reload).not.toHaveBeenCalled();
  });

  it("decides before the first paint, so an answer it has does not flicker", () => {
    const asked = vi.spyOn(stubWorker({}, {}, false).worker, "addEventListener");
    const askedBeforePaint = vi.fn();
    // Runs after the layout effects inside it, and before any other effect.
    function Page({ children }: { children: ReactNode }) {
      useLayoutEffect(() => askedBeforePaint(asked.mock.calls.length), []);
      return children;
    }
    render(<Page><NotFound /></Page>, { wrapper: Portuguese });
    expect(askedBeforePaint).toHaveBeenCalledWith(1);
  });

  it("reloads at once when a new version took over before", () => {
    stubWorker();
    markAppReplaced();
    open();
    expect(reload).toHaveBeenCalledOnce();
  });

  it("does not reload while something that was typed is not saved", () => {
    stubWorker();
    markAppReplaced();
    const letGo = [holdReload(), holdReload()];
    for (const stop of letGo) {
      open().unmount();
      expect(reload).not.toHaveBeenCalled();
      stop();
    }
    open();
    expect(reload).toHaveBeenCalledOnce();
  });

  it("reloads this version once in a tab, however often another takes over", () => {
    const { takeOver } = stubWorker();
    open().unmount();
    open();
    takeOver();
    takeOver();
    expect(unknown()).toBeNull();
    cleanup();
    open();
    takeOver();
    cleanup();
    markAppReplaced();
    open();
    expect(reload).toHaveBeenCalledOnce();
    expect(unknown()).toBeVisible();
  });

  it("reloads again in the same tab for a version after the next", () => {
    stubWorker();
    markAppReplaced();
    open();
    expect(reload).toHaveBeenCalledTimes(1);
    cleanup();
    vi.stubGlobal("__BUILD_ID__", "next");
    open();
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it("does not reload another page after it is gone", () => {
    const { takeOver } = stubWorker();
    open().unmount();
    takeOver();
    expect(reload).not.toHaveBeenCalled();
  });

  it("does not take a first install for a new version", () => {
    const { takeOver } = stubWorker(null);
    open();
    expect(unknown()).toBeVisible();
    takeOver();
    expect(update).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it("says so when it cannot look", async () => {
    stubWorker();
    update.mockRejectedValue(new TypeError("Failed to fetch"));
    open();
    await look();
    expect(unknown()).toBeVisible();
  });

  it("stays when it cannot remember the reload", () => {
    const { takeOver } = stubWorker();
    vi.stubGlobal("sessionStorage", {
      getItem: () => { throw new Error("blocked"); },
      setItem: () => { throw new Error("blocked"); },
    });
    open();
    expect(unknown()).toBeVisible();
    takeOver();
    expect(reload).not.toHaveBeenCalled();
  });

  it("shows where there are no service workers", () => {
    vi.stubGlobal("navigator", {});
    open();
    expect(screen.getByRole("heading", { name: "404" })).toBeVisible();
  });
});
