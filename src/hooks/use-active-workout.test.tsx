import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { onlineManager } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SyncConflictDialog } from "@/components/sessions/sync-conflict-dialog";
import { toast } from "@/components/ui/toast";
import { deleteOfflineDb } from "@/lib/offline-workouts/db";
import {
  complete,
  DEVICE_A,
  DEVICE_B,
  serverWorkout,
  SESSION_ID,
  USER_A,
} from "@/lib/offline-workouts/fixtures";
import * as store from "@/lib/offline-workouts/store";
import { refuse, renderWithApi } from "@/test/api";
import { speak, Switching } from "@/test/locale";
import { breakStorage } from "@/test/storage";
import { useActiveWorkout } from "./use-active-workout";
import { useDeviceControl } from "./use-device-control";

const session = vi.hoisted(() => ({ userId: "" }));
vi.mock("@/lib/session-client", () => ({ getSession: async () => ({ user: { id: session.userId } }) }));
vi.mock("@/hooks/use-account", () => ({ useAccount: () => ({ userId: USER_A, known: true }) }));

// The card in the page and the region for screen readers say it too.
const inToast = { selector: "[data-slot=toast-title]" };

function Workout({ deviceId = DEVICE_A }: { deviceId?: string }) {
  const { local, serverError, sync, change, refresh, takeServerVersion } = useActiveWorkout({
    sessionId: SESSION_ID,
    deviceId,
    authenticated: true,
  });
  useDeviceControl({ sessionId: SESSION_ID, deviceId, register: true, refresh });
  return (
    <>
      <output>{local?.snapshot ? "loaded" : serverError ?? "nothing"}</output>
      <output data-testid="sync">{sync.type}{sync.type === "storage-error" && `: ${sync.message}`}</output>
      <button onClick={() => void change(complete(1))}>Complete</button>
      {sync.type === "blocked" && (
        <SyncConflictDialog sessionId={SESSION_ID} block={sync.block} onUseServerVersion={async () => { await takeServerVersion(); }} />
      )}
    </>
  );
}

beforeEach(async () => {
  // A toast outlives its page, so the next test would find it.
  toast.dismiss();
  await deleteOfflineDb();
});
afterEach(() => {
  vi.restoreAllMocks();
});

const answers = {
  "session.getById": () => serverWorkout(),
  "device.register": () => ({}),
  "session.command": () => refuse(409, "STALE_REVISION"),
};

describe("useActiveWorkout", () => {
  it("sends and registers nothing when the language changes", async () => {
    const { request } = renderWithApi(<Workout />, {
      ...answers,
      // No answer, so the command stays queued.
      "session.command": () => {
        throw new TypeError("Failed to fetch");
      },
    }, { wrapper: Switching });
    await screen.findByText("loaded");
    await userEvent.click(screen.getByText("Complete"));
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith("session.command", expect.anything())
    );
    await waitFor(() => expect(screen.getByTestId("sync")).toHaveTextContent("queued"));
    const before = request.mock.calls.length;
    act(() => speak("pt-PT"));
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(request.mock.calls.slice(before)).toEqual([]);
  });

  it("explains in the current language why a change was not saved", async () => {
    renderWithApi(<Workout deviceId={DEVICE_B} />, answers, { wrapper: Switching });
    await screen.findByText("loaded");
    act(() => speak("pt-PT"));
    await userEvent.click(screen.getByText("Complete"));
    expect(await screen.findByText("Outro dispositivo controla este treino.")).toBeVisible();
  });

  it("says once that the server refused a change", async () => {
    renderWithApi(<Workout />, answers, { wrapper: Switching });
    await screen.findByText("loaded");
    await userEvent.click(screen.getByText("Complete"));
    expect(await screen.findByText(/^The server rejected an offline change/, inToast)).toBeVisible();
    act(() => speak("pt-PT"));
    expect(await screen.findAllByText(/^O servidor recusou uma alteração/, inToast)).toHaveLength(1);
    expect(screen.queryByText(/^The server rejected/, inToast)).toBeNull();
  });

  it.each([
    [400, "BAD_REQUEST", "notAWorkout"],
    [404, "NOT_FOUND", "noWorkoutHere"],
    [500, "INTERNAL_SERVER_ERROR", "unexpected"],
  ])("explains a read that fails with %i", async (status, code, key) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    renderWithApi(<Workout />, {
      ...answers,
      "session.getById": () => refuse(status, code, "select secret"),
    });
    expect(await screen.findByText(key)).toBeVisible();
  });

  it("shows one toast for a refused change, however often the page opens", async () => {
    const sentence = "The server rejected an offline change, because this workout was changed from another device.";
    const { unmount } = renderWithApi(<Workout />, answers);
    await screen.findByText("loaded");
    await userEvent.click(screen.getByText("Complete"));
    await screen.findByText(sentence, inToast);
    unmount();
    renderWithApi(<Workout />, answers);
    await waitFor(() => expect(screen.getByTestId("sync")).toHaveTextContent("blocked"));
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(screen.getAllByText(sentence, inToast)).toHaveLength(1);
  });

  describe("a change that the page before this one had yet to save", () => {
    const toasts = () => document.querySelectorAll("[data-slot=toast-title]");
    const sends = ({ request }: ReturnType<typeof renderWithApi>) =>
      request.mock.calls.filter(([path]) => path === "session.command").length;

    /** Tap and reopen the page. It reads the queue before the change is in it, and again before the answer. */
    async function reopenTooSoon(answer: () => unknown) {
      const { enqueue, beginAttempt } = store;
      const [save, read, reply] = [1, 2, 3].map(() => Promise.withResolvers<void>());
      vi.spyOn(store, "enqueue").mockImplementation(async (...change) => {
        await save.promise;
        return enqueue(...change);
      });
      const before = renderWithApi(<Workout />, {
        ...answers,
        "session.command": () => reply.promise.then(answer),
      });
      await screen.findByText("loaded");
      await userEvent.click(screen.getByText("Complete"));
      before.unmount();

      const attempts = vi.spyOn(store, "beginAttempt").mockImplementation(beginAttempt);
      const reopened = renderWithApi(<Workout />, {
        ...answers,
        "session.getById": () => read.promise.then(() => serverWorkout()),
      });
      await screen.findByText("loaded");
      await waitFor(() => expect(attempts.mock.settledResults).toEqual([{ type: "fulfilled", value: null }]));
      save.resolve();
      await waitFor(() => expect(sends(before)).toBe(1));
      read.resolve();
      await waitFor(() => expect(screen.getByTestId("sync")).toHaveTextContent("queued"));
      expect(toasts()).toHaveLength(0);
      reply.resolve();
      return { sent: () => [sends(before), sends(reopened)] };
    }

    it("shows its refusal once and keeps it", async () => {
      const { sent } = await reopenTooSoon(answers["session.command"]);
      await waitFor(() => expect(screen.getByTestId("sync")).toHaveTextContent("blocked"));
      await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
      expect(toasts()).toHaveLength(1);
      expect(toasts()[0]).toHaveTextContent(/^The server rejected an offline change/);
      expect(sent()).toEqual([1, 0]);
      expect(await store.readLocalWorkout(SESSION_ID, USER_A)).toMatchObject({
        queue: [{ envelope: { command: complete(1) } }],
        block: { code: "STALE_REVISION" },
      });
    });

    it("says nothing once it is saved", async () => {
      const { sent } = await reopenTooSoon(() => ({ result: { revision: 4 } }));
      await waitFor(() => expect(screen.getByTestId("sync")).toHaveTextContent("idle"));
      await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
      expect(toasts()).toHaveLength(0);
      expect(sent()).toEqual([1, 0]);
      expect(await store.readLocalWorkout(SESSION_ID, USER_A)).toMatchObject({
        queue: [],
        snapshot: { revision: 4 },
      });
    });
  });

  it("says that it is offline when a read cannot start", async () => {
    onlineManager.setOnline(false);
    try {
      renderWithApi(<Workout />, answers);
      expect(await screen.findByText("offline")).toBeVisible();
    } finally {
      onlineManager.setOnline(true);
    }
  });

  it("says that storage failed when a change could not be saved", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    renderWithApi(<Workout />, answers);
    await screen.findByText("loaded");
    breakStorage();
    await userEvent.click(screen.getByText("Complete"));
    expect(await screen.findByText("Unable to use offline storage.")).toBeVisible();
  });

  it("says that storage failed when the changes to send cannot be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    renderWithApi(<Workout />, answers);
    await screen.findByText("loaded");
    breakStorage();
    act(() => void window.dispatchEvent(new Event("online")));
    await waitFor(() =>
      expect(screen.getByTestId("sync")).toHaveTextContent("storage-error: storage")
    );
  });

  describe("using the server's version", () => {
    const failure = () =>
      within(screen.getByTestId("sync-conflict-dialog")).findByRole("alert");
    /** Open a blocked workout and accept the question. `before` runs last. */
    async function useServerVersion(found: () => unknown, before: () => unknown = () => {}) {
      const handlers = { ...answers };
      renderWithApi(<Workout />, handlers);
      await screen.findByText("loaded");
      await userEvent.click(screen.getByText("Complete"));
      await userEvent.click(await screen.findByRole("button", { name: "Use server version" }));
      const question = await screen.findByRole("alertdialog");
      handlers["session.getById"] = found as typeof serverWorkout;
      before();
      await userEvent.click(within(question).getByRole("button", { name: "Use server version" }));
    }

    it("says that storage failed", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      await useServerVersion(serverWorkout, breakStorage);
      expect(await failure()).toHaveTextContent("Unable to use offline storage.");
    });

    it("asks for the account that owns the workout", async () => {
      session.userId = "someone else";
      await useServerVersion(() => refuse(404, "NOT_FOUND"));
      expect(await failure()).toHaveTextContent(
        "Sign in with the account that started this workout."
      );
    });
  });
});
