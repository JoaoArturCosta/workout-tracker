import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AccountScope } from "@/components/providers";
import { LocaleProvider } from "@/components/locale-provider";
import { deleteOfflineDb, getDeviceId, transact } from "@/lib/offline-workouts/db";
import {
  complete,
  DEVICE_A,
  serverWorkout,
  USER_A as ANA,
  USER_B as BEA,
} from "@/lib/offline-workouts/fixtures";
import * as store from "@/lib/offline-workouts/store";
import { breakStorage } from "@/test/storage";
import { wasAccountDeleted } from "./deleted-account";
import { api } from "./trpc";
import { leaveDeletedAccount, SessionProvider, useSession } from "./session-client";

const workoutOf: Record<string, string> = {
  [ANA]: "aaaaaaaa-0000-4000-8000-000000000001",
  [BEA]: "bbbbbbbb-0000-4000-8000-000000000001",
};
const stored = async (userId: string) =>
  (await store.readLocalWorkout(workoutOf[userId], userId)).snapshot !== null;
const deletedAnswer = { code: "ACCOUNT_DELETED", accountId: ANA };

/** What the server answers, by a part of the address. */
let answers: Record<string, () => Response | Promise<Response>>;
/** The account that the session cookie names. Only signing out as that one clears it. */
let cookie: string | null;
/** What this device held of Ana when it signed out. */
let heldAtSignOut: boolean | null;
/** The server says it each time, for as long as the browser sends that cookie. */
const sayDeleted = () => {
  cookie = ANA;
  answers["/session"] = () => Response.json(cookie === ANA ? deletedAnswer : null);
};
const unsubscribe = vi.fn(async () => true);
const replace = vi.fn();
let pathname = "/progress";

const memory = () => {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
    key: (index: number) => [...items.keys()][index] ?? null,
    get length() {
      return items.size;
    },
  };
};
let local: ReturnType<typeof memory>;

beforeEach(async () => {
  await deleteOfflineDb();
  await getDeviceId();
  for (const userId of [ANA, BEA]) {
    await store.adoptServer(serverWorkout({ id: workoutOf[userId], userId }));
    await store.enqueue(workoutOf[userId], DEVICE_A, complete(1));
  }
  local = memory();
  vi.stubGlobal("localStorage", local);
  vi.stubGlobal("sessionStorage", memory());
  local.setItem("last-account", ANA);
  local.setItem(`coached:${ANA}`, "1");
  local.setItem(`coached:${BEA}`, "1");
  local.setItem("locale", "pt-PT");
  pathname = "/progress";
  answers = {
    "/csrf": () => Response.json({ csrfToken: "t" }),
  };
  cookie = null;
  heldAtSignOut = null;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url).endsWith("/signout") && answers["/csrf"]) {
        heldAtSignOut = await stored(ANA);
        const named = new Headers(init?.headers).get("x-account-id");
        if (!named || named === cookie) cookie = null;
        return Response.json({ url: "https://x.test/" });
      }
      const answer = Object.entries(answers).find(([part]) => String(url).includes(part));
      if (!answer) throw new TypeError("Failed to fetch");
      return answer[1]();
    })
  );
  vi.stubGlobal("location", {
    replace,
    href: "https://x.test/",
    get pathname() {
      return pathname;
    },
  });
  vi.stubGlobal("navigator", {
    onLine: true,
    language: "en",
    languages: ["en"],
    serviceWorker: {
      getRegistration: async () => ({
        pushManager: { getSubscription: async () => ({ unsubscribe }) },
      }),
    },
  });
  vi.clearAllMocks();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  // A refused read is tried again a second later, also when its page is gone.
  vi.stubGlobal("fetch", () => new Promise(() => {}));
});

function Page({ reads = false }: { reads?: boolean }) {
  const { status } = useSession();
  api.template.getAll.useQuery(undefined, { enabled: reads && status === "authenticated" });
  return <p>{status}</p>;
}
const open = (reads = false) =>
  render(
    <LocaleProvider>
      <SessionProvider>
        <AccountScope>
          <Page reads={reads} />
        </AccountScope>
      </SessionProvider>
    </LocaleProvider>
  );

const expectForgotten = async () => {
  await waitFor(() => expect(replace).toHaveBeenCalledWith("/"));
  expect(await stored(ANA)).toBe(false);
  expect(await stored(BEA)).toBe(true);
  expect(await store.listUnsyncedWorkouts(BEA)).toHaveLength(1);
  expect(local.getItem("last-account")).toBeNull();
  expect(local.getItem(`coached:${ANA}`)).toBeNull();
  expect(local.getItem(`coached:${BEA}`)).toBe("1");
  expect(local.getItem("locale")).toBe("pt-PT");
  expect(unsubscribe).toHaveBeenCalledOnce();
};
const expectUntouched = async () => {
  // Long enough for a removal that should not come.
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  expect(await stored(ANA)).toBe(true);
  expect(await store.listUnsyncedWorkouts(ANA)).toHaveLength(1);
  expect(local.getItem("last-account")).toBe(ANA);
  expect(replace).not.toHaveBeenCalled();
};
const signedIn = () => Response.json({ user: { id: ANA }, expires: "" });
const refused = (deletedAccountId: string | null) =>
  Response.json(
    [
      {
        error: {
          message: "",
          code: -32001,
          data: {
            code: "UNAUTHORIZED",
            httpStatus: 401,
            domainErrorCode: deletedAccountId && "ACCOUNT_DELETED",
            deletedAccountId,
          },
        },
      },
    ],
    { status: 401 }
  );

describe("a device that learns of a deleted account", () => {
  it("removes that person's data when it asks who is signed in, and only then signs out", async () => {
    sayDeleted();
    open();
    await expectForgotten();
    expect(screen.getByText("unauthenticated")).toBeInTheDocument();
    expect(cookie).toBeNull();
    expect(heldAtSignOut).toBe(false);
  });

  it("still learns it after a request that no page heard, or a page that closed too soon", async () => {
    sayDeleted();
    // As a script or an older tab asks.
    await fetch("/api/auth/session");
    // The server answers, and the page closes before it could note anything.
    const answer = answers["/session"];
    const closed = Promise.withResolvers<Response>();
    const gone = vi.fn(async () => {
      await answer();
      return closed.promise;
    });
    answers["/session"] = gone;
    const { unmount } = open();
    await waitFor(() => expect(gone).toHaveBeenCalled());
    unmount();
    await expectUntouched();
    expect(cookie).toBe(ANA);
    closed.reject(new TypeError("The page is gone"));

    answers["/session"] = answer;
    open();
    await expectForgotten();
    expect(cookie).toBeNull();
  });

  it("does not sign out someone who signed in there meanwhile", async () => {
    sayDeleted();
    const remove = store.removeWorkoutsOf;
    vi.spyOn(store, "removeWorkoutsOf").mockImplementation(async (userId) => {
      cookie = BEA;
      await remove(userId);
    });
    open();
    await expectForgotten();
    expect(heldAtSignOut).toBe(false);
    expect(cookie).toBe(BEA);
  });

  it("keeps the session when it could not remove everything, and tries again", async () => {
    const broken = breakStorage();
    vi.spyOn(console, "error").mockImplementation(() => {});
    sayDeleted();
    // Not even the note could be written.
    local.setItem = () => {
      throw new Error("full");
    };
    const { unmount } = open();
    await waitFor(() => expect(replace).toHaveBeenCalled());
    expect(cookie).toBe(ANA);
    unmount();

    broken.mockRestore();
    open();
    await waitFor(async () => expect(await stored(ANA)).toBe(false));
    await waitFor(() => expect(cookie).toBeNull());
  });

  it("does not leave the page before the removal has ended", async () => {
    let release = false;
    // As a save in another tab does, which the removal has to wait for.
    const save = transact(["snapshots"], async (tx) => {
      while (!release) await tx.objectStore("snapshots").count();
    });
    sayDeleted();
    open();
    await waitFor(() => expect(local.getItem("accounts-to-forget")).not.toBeNull());
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(replace).not.toHaveBeenCalled();
    expect(cookie).toBe(ANA);
    release = true;
    await save;
    await expectForgotten();
  });

  it("removes the data and leaves also when it cannot sign out", async () => {
    sayDeleted();
    delete answers["/csrf"];
    open();
    await expectForgotten();
    expect(cookie).toBe(ANA);
  });

  it("does it on any other request too", async () => {
    answers["/session"] = signedIn;
    answers["/api/trpc"] = () => refused(ANA);
    open(true);
    await expectForgotten();
  });

  it.each(["/feedback", "/coach", "/coach/clients"])("leaves %s for the page that says it", async (at) => {
    pathname = at;
    answers["/session"] = () => Response.json(deletedAnswer);
    open();
    await expectForgotten();
    expect(wasAccountDeleted()).toBe(true);
  });

  it("does it when it opened offline and the connection returns", async () => {
    open();
    await screen.findByText("unauthenticated");
    await expectUntouched();
    answers["/session"] = () => Response.json(deletedAnswer);
    act(() => void window.dispatchEvent(new Event("online")));
    await expectForgotten();
  });

  it.each([
    ["is only signed out", () => Response.json(null)],
    ["gets a 503", () => new Response(null, { status: 503 })],
    ["gets something that is no answer of the app", () => new Response("<html>", { status: 200 })],
    ["gets the code without an id", () => Response.json({ code: "ACCOUNT_DELETED" })],
    ["gets an id without the code", () => Response.json({ accountId: ANA })],
  ])("removes nothing when it %s", async (_, answer) => {
    answers["/session"] = answer;
    open();
    await expectUntouched();
  });

  it("removes nothing for a 401 that names no deleted account", async () => {
    answers["/session"] = signedIn;
    answers["/api/trpc"] = () => refused(null);
    open(true);
    await expectUntouched();
  });
});

describe("two tabs", () => {
  const hear = (ids: string[]) =>
    act(async () => {
      window.dispatchEvent(
        new StorageEvent("storage", { key: "accounts-to-forget", newValue: JSON.stringify(ids) })
      );
    });

  it("leaves the page when another tab learned it", async () => {
    answers["/session"] = signedIn;
    open();
    await screen.findByText("authenticated");
    await hear([ANA]);
    await expectForgotten();
  });

  it("stays open for someone else", async () => {
    answers["/session"] = signedIn;
    open();
    await screen.findByText("authenticated");
    await hear([BEA]);
    await expectUntouched();
    expect(await stored(BEA)).toBe(true);
  });

  it("tells the others before it starts, so that a closed tab stops nothing", async () => {
    const broken = breakStorage();
    vi.spyOn(console, "error").mockImplementation(() => {});
    answers["/session"] = () => Response.json(deletedAnswer);
    const view = open();
    await waitFor(() => expect(replace).toHaveBeenCalled());
    expect(JSON.parse(local.getItem("accounts-to-forget")!)).toEqual([ANA]);
    view.unmount();

    // It opens again while the browser still refuses. The note has to survive that too.
    const second = open();
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    second.unmount();
    broken.mockRestore();
    expect(await stored(ANA)).toBe(true);
    expect(JSON.parse(local.getItem("accounts-to-forget")!)).toEqual([ANA]);

    // Without an answer nobody knows whether the account is back, so it waits.
    answers = {};
    const third = open();
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(await stored(ANA)).toBe(true);
    third.unmount();

    // It finishes as soon as the server answers, whoever that says is signed in.
    answers["/session"] = () => Response.json({ user: { id: BEA }, expires: "" });
    open();
    await waitFor(async () => expect(await stored(ANA)).toBe(false));
    await waitFor(() => expect(local.getItem("accounts-to-forget")).toBeNull());
    expect(await stored(BEA)).toBe(true);
  });
});

describe("an account that a backup brought back", () => {
  const note = (...ids: string[]) =>
    local.setItem("accounts-to-forget", JSON.stringify(ids));

  it("keeps its data when it is signed in, and the note goes", async () => {
    note(ANA);
    answers["/session"] = signedIn;
    open();
    await screen.findByText("authenticated");
    await expectUntouched();
    expect(local.getItem("accounts-to-forget")).toBeNull();
    expect(wasAccountDeleted()).toBe(false);
  });

  it("keeps it too when someone else is still to be forgotten there", async () => {
    note(BEA, ANA);
    answers["/session"] = signedIn;
    open();
    await waitFor(async () => expect(await stored(BEA)).toBe(false));
    await waitFor(() => expect(local.getItem("accounts-to-forget")).toBeNull());
    await expectUntouched();
    expect(wasAccountDeleted()).toBe(false);
  });

  it("keeps it in a tab that hears of a note which was there before", async () => {
    answers["/session"] = signedIn;
    open();
    await screen.findByText("authenticated");
    await act(async () => {
      const [oldValue, newValue] = [JSON.stringify([BEA, ANA]), JSON.stringify([ANA])];
      window.dispatchEvent(
        new StorageEvent("storage", { key: "accounts-to-forget", oldValue, newValue })
      );
    });
    await expectUntouched();
  });

  it("still finishes a removal when nobody is signed in", async () => {
    note(ANA);
    answers["/session"] = () => Response.json(null);
    open();
    await waitFor(async () => expect(await stored(ANA)).toBe(false));
    await waitFor(() => expect(local.getItem("accounts-to-forget")).toBeNull());
    expect(wasAccountDeleted()).toBe(true);
    expect(await stored(BEA)).toBe(true);
  });
});

describe("the page it lands on", () => {
  it("says it until someone signs in, and never loads itself for ever", async () => {
    answers["/session"] = () => Response.json(deletedAnswer);
    pathname = "/";
    expect(wasAccountDeleted()).toBe(false);
    const first = open();
    await waitFor(() => expect(replace).toHaveBeenCalledOnce());
    expect(wasAccountDeleted()).toBe(true);
    first.unmount();

    // A browser that keeps the cookie gets the same answer again.
    open().unmount();
    open();
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(replace).toHaveBeenCalledOnce();

    answers["/session"] = () => Response.json({ user: { id: BEA }, expires: "" });
    act(() => void window.dispatchEvent(new Event("online")));
    await waitFor(() => expect(wasAccountDeleted()).toBe(false));
  });
});

describe("after deleting the account on this device", () => {
  it("removes the data like every other device does", async () => {
    answers["/session"] = () => Response.json(deletedAnswer);
    await leaveDeletedAccount();
    await expectForgotten();
  });

  it.each([
    ["the wipe is turned off", () => Response.json(null)],
    ["the server does not answer", () => new Response(null, { status: 503 })],
  ])("only opens Home when %s", async (_, answer) => {
    answers["/session"] = answer;
    await leaveDeletedAccount();
    expect(replace).toHaveBeenCalledWith("/");
    expect(await stored(ANA)).toBe(true);
    expect(wasAccountDeleted()).toBe(false);
  });
});
