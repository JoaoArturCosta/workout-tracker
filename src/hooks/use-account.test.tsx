import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useAccount } from "./use-account";

const session = vi.hoisted(() => ({
  current: { data: null as unknown, status: "loading" },
}));
vi.mock("@/lib/session-client", () => ({ useSession: () => session.current }));

const signedIn = (id: string) => ({
  data: { user: { id } },
  status: "authenticated",
});
const signedOut = { data: null, status: "unauthenticated" };
const loading = { data: null, status: "loading" };

describe("useAccount", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    const stored = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => void stored.set(key, value),
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("waits for the session, then falls back to the last account", () => {
    window.localStorage.setItem("last-account", "ana");
    session.current = loading;
    const { result } = renderHook(() => useAccount());
    expect(result.current.known).toBe(false);
    act(() => void vi.advanceTimersByTime(3_000));
    expect(result.current).toEqual({ userId: "ana", known: true });
  });

  it("keeps the account after signing out, until another one signs in", () => {
    session.current = signedIn("ana");
    const { result, rerender } = renderHook(() => useAccount());
    expect(result.current).toEqual({ userId: "ana", known: true });
    session.current = signedOut;
    rerender();
    expect(result.current).toEqual({ userId: "ana", known: true });
    session.current = signedIn("bea");
    rerender();
    expect(result.current).toEqual({ userId: "bea", known: true });
    session.current = signedOut;
    rerender();
    expect(result.current).toEqual({ userId: "bea", known: true });
  });

  it("is never known without an account while one is remembered", () => {
    window.localStorage.setItem("last-account", "ana");
    session.current = signedOut;
    const seen: ReturnType<typeof useAccount>[] = [];
    renderHook(() => seen.push(useAccount()));
    expect(seen.filter(({ known }) => known).map(({ userId }) => userId)).toEqual(
      seen.filter(({ known }) => known).map(() => "ana")
    );
    expect(seen.at(-1)).toEqual({ userId: "ana", known: true });
  });
});
