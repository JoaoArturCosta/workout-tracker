import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Each import is one tab: a module holds one channel. */
const openTab = async () => {
  vi.resetModules();
  return import("./tabs");
};

describe("tabs", () => {
  beforeEach(() => {
    const channels = new Set<EventTarget>();
    vi.stubGlobal(
      "BroadcastChannel",
      class extends EventTarget {
        constructor() {
          super();
          channels.add(this);
        }
        postMessage(data: string) {
          for (const other of channels) {
            if (other !== this) {
              other.dispatchEvent(new MessageEvent("message", { data }));
            }
          }
        }
      }
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it("tells the other tabs, not its own, until they stop listening", async () => {
    const [one, two] = [await openTab(), await openTab()];
    const [own, other] = [vi.fn(), vi.fn()];
    one.onOtherTabChange(own);
    const stop = two.onOtherTabChange(other);
    one.announceChange("workout-1");
    expect(other).toHaveBeenCalledExactlyOnceWith("workout-1");
    expect(own).not.toHaveBeenCalled();
    stop();
    one.announceChange("workout-1");
    expect(other).toHaveBeenCalledOnce();
  });

  it("tells its own tab once, not the others, until it stops listening", async () => {
    const [one, two] = [await openTab(), await openTab()];
    const [own, other] = [vi.fn(), vi.fn()];
    const stop = one.onOwnTabChange(own);
    two.onOwnTabChange(other);
    one.announceChange("workout-1");
    expect(own).toHaveBeenCalledExactlyOnceWith("workout-1");
    expect(other).not.toHaveBeenCalled();
    stop();
    one.announceChange("workout-1");
    expect(own).toHaveBeenCalledOnce();
  });

  it("tells only its own tab in a browser without BroadcastChannel", async () => {
    vi.stubGlobal("BroadcastChannel", undefined);
    const tab = await openTab();
    const own = vi.fn();
    tab.onOwnTabChange(own);
    tab.onOtherTabChange(vi.fn())();
    tab.announceChange("workout-1");
    expect(own).toHaveBeenCalledOnce();
  });
});
