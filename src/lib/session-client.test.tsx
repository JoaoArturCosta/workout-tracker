import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getSession, SessionProvider, useSession } from "./session-client";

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
