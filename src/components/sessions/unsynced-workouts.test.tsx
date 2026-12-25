import { screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { listUnsyncedWorkouts } from "@/lib/offline-workouts/store";
import { api } from "@/lib/trpc";
import { renderWithApi } from "@/test/api";
import { Marked, Portuguese, untranslatedText } from "@/test/locale";
import { UnsyncedWorkouts } from "./unsynced-workouts";

vi.mock("@/hooks/use-account", () => ({
  useAccount: () => ({ userId: "me", known: true }),
}));
vi.mock("@/hooks/use-command-sender", () => ({ useCommandSender: () => vi.fn() }));
vi.mock("@/lib/offline-workouts/sync", () => ({
  drainAll: () => new Promise((resolve) => setTimeout(() => resolve(1), 50)),
}));
vi.mock("@/lib/offline-workouts/store", () => ({
  listUnsyncedWorkouts: vi.fn(async () => []),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a href="#">{children}</a>,
}));

const templateId = "10000000-0000-4000-8000-000000000001";

function Numbers() {
  api.progress.getSessionHistory.useQuery({ timeframe: "week", limit: 50 });
  api.session.getHistory.useQuery({ limit: 3 });
  api.session.getPriorSetValues.useQuery({ templateId } as never);
  return null;
}

it("reads history, Progress and the last set values again after sending an ended workout", async () => {
  const { request } = renderWithApi(
    <>
      <Numbers />
      <UnsyncedWorkouts />
    </>,
    {
      "progress.getSessionHistory": () => [],
      "session.getHistory": () => [],
      "session.getPriorSetValues": () => ({}),
    }
  );
  await waitFor(() => {
    for (const path of [
      "progress.getSessionHistory",
      "session.getHistory",
      "session.getPriorSetValues",
    ]) {
      expect(request.mock.calls.filter(([called]) => called === path)).toHaveLength(2);
    }
  });
});

it("has no text outside the messages", async () => {
  vi.mocked(listUnsyncedWorkouts).mockResolvedValue([{ sessionId: "s", name: "Xpto" }]);
  renderWithApi(<UnsyncedWorkouts />, {}, { wrapper: Marked });
  expect(await screen.findByText("Xpto")).toBeVisible();
  expect(untranslatedText(["Xpto"])).toEqual([]);
});

it("names a workout that has no name", async () => {
  vi.mocked(listUnsyncedWorkouts).mockResolvedValue([{ sessionId: "s", name: null }]);
  renderWithApi(<UnsyncedWorkouts />, {}, { wrapper: Portuguese });
  expect(await screen.findByText("Treino")).toBeVisible();
});
