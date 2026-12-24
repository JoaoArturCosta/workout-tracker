import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";

import { listUnsyncedWorkouts } from "@/lib/offline-workouts/store";
import { renderWithApi } from "@/test/api";
import { Marked, untranslatedText } from "@/test/locale";
import { useStartWorkout } from "./use-start-workout";

vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }));
vi.mock("@/hooks/use-account", () => ({ useAccount: () => ({ userId: "me", known: true }) }));
vi.mock("@/hooks/use-command-sender", () => ({ useCommandSender: () => vi.fn() }));
vi.mock("@/hooks/use-device-id", () => ({ useDeviceId: () => "device" }));
vi.mock("@/lib/offline-workouts/sync", () => ({ drainAll: async () => 0 }));
vi.mock("@/lib/offline-workouts/store", () => ({
  ANY_ACCOUNT: "any",
  adoptServer: vi.fn(async () => {}),
  dropReplacedWorkouts: vi.fn(async () => {}),
  listUnsyncedWorkouts: vi.fn(async () => []),
}));
beforeEach(() => vi.mocked(listUnsyncedWorkouts).mockResolvedValue([]));

function Starter() {
  const { startWorkout } = useStartWorkout();
  return <button data-testid="start" onClick={() => void startWorkout("template")} />;
}

async function start(handlers: Parameters<typeof renderWithApi>[1]) {
  const view = renderWithApi(<Starter />, handlers, { wrapper: Marked });
  await userEvent.click(screen.getByTestId("start"));
  return view;
}

const active = () => ({ id: "old", templateName: "Xpto" });

it("asks before it replaces an Active workout", async () => {
  const { request } = await start({ "session.getCurrent": active });
  expect(await screen.findByText("⟦Xpto is still active⟧")).toBeVisible();
  expect(untranslatedText()).toEqual([]);
  expect(request).not.toHaveBeenCalledWith("session.start", expect.anything());
});

it("names the workout whose changes did not sync", async () => {
  vi.mocked(listUnsyncedWorkouts).mockResolvedValue([{ sessionId: "old", name: "Xpto" }]);
  await start({ "session.getCurrent": active });
  expect(await screen.findByText(/^⟦Xpto has changes that did not sync/)).toBeVisible();
  expect(untranslatedText()).toEqual([]);
});

it("says that it started", async () => {
  await start({
    "session.getCurrent": () => null,
    "session.start": () => ({ id: "new", userId: "me" }),
  });
  expect(await screen.findByText("⟦Workout started⟧")).toBeVisible();
});

it("logs the message of the server when it fails, and does not show it", async () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  await start({
    "session.getCurrent": () => {
      throw new Error("Failed query: select …");
    },
  });
  await waitFor(() =>
    expect(screen.getByText("⟦Unable to start the workout⟧")).toBeVisible()
  );
  expect(untranslatedText()).toEqual([]);
  expect(logged.mock.calls).toEqual([
    [expect.objectContaining({ message: "Failed query: select …" })],
  ]);
  logged.mockRestore();
});
