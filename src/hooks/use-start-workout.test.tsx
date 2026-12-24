import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";

import { listUnsyncedWorkouts } from "@/lib/offline-workouts/store";
import { refuse, renderWithApi } from "@/test/api";
import { Marked, Portuguese, speak, Switching, untranslatedText } from "@/test/locale";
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

async function start(handlers: Parameters<typeof renderWithApi>[1], wrapper = Marked) {
  const view = renderWithApi(<Starter />, handlers, { wrapper });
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

it("names an Active workout that has no name", async () => {
  await start({ "session.getCurrent": () => ({ id: "old", templateName: null }) }, Portuguese);
  expect(await screen.findByText("Treino ainda está ativo")).toBeVisible();
});

it("names the workout whose changes did not sync", async () => {
  vi.mocked(listUnsyncedWorkouts).mockResolvedValue([{ sessionId: "old", name: "Xpto" }]);
  await start({ "session.getCurrent": active });
  expect(await screen.findByText(/^⟦Xpto has changes that did not sync/)).toBeVisible();
  expect(untranslatedText()).toEqual([]);
});

it("names that workout in the language of the moment, also when it has no name", async () => {
  vi.mocked(listUnsyncedWorkouts).mockResolvedValue([{ sessionId: "old", name: null }]);
  await start({ "session.getCurrent": () => ({ id: "old", templateName: null }) }, Switching);
  expect(await screen.findByText(/^Workout has changes that did not sync/)).toBeVisible();
  act(() => speak("pt-PT"));
  expect(await screen.findByText(/^Treino tem alterações/)).toBeVisible();
});

it("says that it started", async () => {
  await start({
    "session.getCurrent": () => null,
    "session.start": () => ({ id: "new", userId: "me" }),
  });
  expect(await screen.findByText("⟦Workout started⟧")).toBeVisible();
});

it("neither shows nor logs the server's own words when it fails", async () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  await start({
    "session.getCurrent": () => refuse(500, "INTERNAL_SERVER_ERROR", "Failed query: select …"),
  });
  await waitFor(() =>
    expect(screen.getByText("⟦Unable to start the workout.⟧")).toBeVisible()
  );
  expect(untranslatedText()).toEqual([]);
  expect(logged.mock.calls).toEqual([
    [{ code: "INTERNAL_SERVER_ERROR", httpStatus: 500, domainErrorCode: "INTERNAL_SERVER_ERROR" }],
  ]);
  logged.mockRestore();
});

it.each([
  [400, "EMPTY_TEMPLATE", "Add at least one exercise to this template before starting."],
  [400, "TEMPLATE_ARCHIVED", "This template is archived. Restore it before starting."],
  // The server gives this code to an archived template too.
  [404, "TEMPLATE_NOT_FOUND", "This template is not available."],
])("explains a refusal with %i %s", async (status, code, sentence) => {
  await start({
    "session.getCurrent": () => null,
    "session.start": () => refuse(status, code, "Server English"),
  });
  expect(await screen.findByText(`⟦${sentence}⟧`)).toBeVisible();
  expect(untranslatedText()).toEqual([]);
});

// Last: its toast stays, and would be untranslated text to the others.
it("says so in the language of that moment", async () => {
  let answer: (value: object) => void = () => {};
  const { request } = await start({
    "session.getCurrent": () => null,
    "session.start": () => new Promise<object>((resolve) => { answer = resolve; }),
  }, Switching);
  await waitFor(() => expect(request).toHaveBeenCalledWith("session.start", expect.anything()));
  act(() => speak("pt-PT"));
  answer({ id: "new", userId: "me" });
  expect(await screen.findByText("Treino iniciado")).toBeVisible();
});
