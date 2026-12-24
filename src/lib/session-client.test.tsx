import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getSession, SessionProvider, signOut, useSession } from "./session-client";

const ana = { user: { id: "ana" }, expires: "" };
let respond: () => Promise<Response>;
const answer = (body: unknown, status = 200) => {
  respond = async () => new Response(JSON.stringify(body), { status });
};
const offline = () => {
  respond = async () => {
    throw new TypeError("Failed to fetch");
  };
};

function Probe() {
  const session = useSession();
  const reason = session.status === "unauthenticated" ? session.reason : "";
  return <p>{[session.status, session.data?.user.id, reason].filter(Boolean).join(" ")}</p>;
}
const show = () =>
  act(async () => {
    render(<SessionProvider><Probe /></SessionProvider>);
  });
const send = (target: EventTarget, event: Event) =>
  act(async () => {
    target.dispatchEvent(event);
  });

beforeEach(() => vi.stubGlobal("fetch", vi.fn(() => respond())));
afterEach(() => vi.unstubAllGlobals());

describe("SessionProvider", () => {
  it("tells signed out from unreachable", async () => {
    answer(null);
    await show();
    screen.getByText("unauthenticated signed-out");
    answer("down", 503);
    await send(window, new Event("online"));
    screen.getByText("unauthenticated unreachable");
  });

  it("signs in once the connection returns", async () => {
    offline();
    await show();
    screen.getByText("unauthenticated unreachable");
    answer(ana);
    await send(window, new Event("online"));
    screen.getByText("authenticated ana");
  });

  it("asks again when the tab is shown, also while signed out", async () => {
    answer(null);
    await show();
    answer(ana);
    await send(document, new Event("visibilitychange"));
    screen.getByText("authenticated ana");
  });

  it("stays signed in while the connection is lost", async () => {
    answer(ana);
    await show();
    offline();
    await send(document, new Event("visibilitychange"));
    screen.getByText("authenticated ana");
    answer(null);
    await send(document, new Event("visibilitychange"));
    screen.getByText("unauthenticated signed-out");
  });

  it("hears of an account change from another tab", async () => {
    answer(ana);
    await show();
    answer({ user: { id: "bea" }, expires: "" });
    await send(
      window,
      new StorageEvent("storage", { key: "nextauth.message", newValue: "{}" })
    );
    screen.getByText("authenticated bea");
  });
});

describe("getSession", () => {
  it("is null when signed out or unreachable", async () => {
    answer(ana);
    expect((await getSession())?.user.id).toBe("ana");
    answer(null);
    expect(await getSession()).toBeNull();
    offline();
    expect(await getSession()).toBeNull();
  });
});

describe("signOut", () => {
  const unsubscribe = vi.fn(async () => true);
  const assign = vi.fn();
  const serve = (sessionAfter: unknown) =>
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        Response.json(url.endsWith("/csrf") ? { csrfToken: "t" } : sessionAfter)
      )
    );
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("location", { assign });
    vi.stubGlobal("navigator", {
      serviceWorker: {
        getRegistration: async () => ({
          pushManager: { getSubscription: async () => ({ unsubscribe }) },
        }),
      },
    });
  });

  it("stops this device's alerts and opens Home", async () => {
    serve(null);
    expect(await signOut()).toBe(true);
    expect(fetch).toHaveBeenCalledWith(
      "/api/auth/signout",
      expect.objectContaining({ method: "POST", body: new URLSearchParams({ csrfToken: "t" }) })
    );
    expect(unsubscribe).toHaveBeenCalledOnce();
    expect(assign).toHaveBeenCalledWith("/");
  });

  it("changes nothing when the server kept the session", async () => {
    serve(ana);
    expect(await signOut()).toBe(false);
    expect(unsubscribe).not.toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
  });

  it.each(["before", "during"])(
    "stays signed out when a session check started %s it answers late",
    async (moment) => {
      let cookie = true;
      let late: Promise<unknown> | undefined;
      const wait = () => new Promise((resolve) => setTimeout(resolve, 20));
      vi.stubGlobal(
        "fetch",
        vi.fn(async (url: string) => {
          if (url.endsWith("/csrf")) {
            if (moment === "during") late = getSession();
            return Response.json({ csrfToken: "t" });
          }
          if (url.endsWith("/signout")) {
            cookie = false;
            return Response.json({});
          }
          const signedIn = cookie;
          await wait();
          // Like the server, renew the cookie of a session that was valid.
          if (signedIn) cookie = true;
          return Response.json(signedIn ? ana : null);
        })
      );
      if (moment === "before") late = getSession();
      expect(await signOut()).toBe(true);
      await late;
      expect(cookie).toBe(false);
    }
  );

  it.each(["session", "csrf", "signout"])(
    "does not wait forever when %s never answers",
    async (stuck) => {
      vi.useFakeTimers();
      // happy-dom's own timer does not follow the fake clock.
      vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
        const stop = new AbortController();
        setTimeout(() => stop.abort(), ms);
        return stop.signal;
      });
      try {
        let hang = true;
        vi.stubGlobal(
          "fetch",
          vi.fn((url: string, init?: RequestInit) => {
            if (hang && url.endsWith(`/${stuck}`)) {
              hang = false;
              return new Promise((_, reject) =>
                init?.signal?.addEventListener("abort", () => reject(new Error("stopped")))
              );
            }
            return Promise.resolve(
              Response.json(url.endsWith("/csrf") ? { csrfToken: "t" } : null)
            );
          })
        );
        const check = stuck === "session" ? getSession() : undefined;
        const left = signOut();
        await vi.advanceTimersByTimeAsync(15_000);
        // A dropped check does not matter; a dropped sign-out must say so.
        expect(await left).toBe(stuck === "session");
        await check;
        // The next try works.
        const again = signOut();
        await vi.advanceTimersByTimeAsync(0);
        expect(await again).toBe(true);
      } finally {
        vi.restoreAllMocks();
        vi.useRealTimers();
      }
    }
  );

  it("changes nothing without a connection", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    expect(await signOut()).toBe(false);
    expect(unsubscribe).not.toHaveBeenCalled();
  });
});
