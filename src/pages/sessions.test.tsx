import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { Marked, Portuguese, render, untranslatedText } from "@/test/locale";
import SessionsPage from "./sessions";

const { getAll, mocks } = vi.hoisted(() => ({
  getAll: vi.fn(),
  mocks: {
    auth: "authenticated",
    current: null as object | null,
    history: [] as object[],
    startingId: null as string | null,
  },
}));

vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }));
vi.mock("@/lib/session-client", () => ({
  signIn: vi.fn(),
  useSession: () => ({ status: mocks.auth, data: { user: { id: "u" } } }),
}));
vi.mock("@/hooks/use-start-workout", () => ({
  useStartWorkout: () => ({ startWorkout: vi.fn(), canStart: true, startingId: mocks.startingId }),
}));
vi.mock("@/components/sessions/stored-workouts", () => ({
  StoredWorkouts: () => null,
}));
vi.mock("@/lib/trpc", () => ({
  api: {
    session: {
      getCurrent: { useQuery: () => ({ data: mocks.current }) },
      getHistory: { useQuery: () => ({ isSuccess: true, data: mocks.history }) },
    },
    template: { getAll: { useQuery: getAll } },
  },
}));

const archived = {
  id: "t",
  name: "Old",
  dayNumber: 1,
  archivedAt: new Date(),
  template_exercises: [],
};

describe("Start workout card", () => {
  beforeEach(() => getAll.mockReset());

  it("explains what to do when every template is archived", () => {
    // Like the server: archived templates come back only when asked for.
    getAll.mockImplementation((input?: { includeArchived?: boolean }) => ({
      isSuccess: true,
      data: input?.includeArchived ? [archived] : [],
    }));
    render(<SessionsPage />);
    expect(screen.getByText("Create a template first.")).toBeInTheDocument();
  });

  it("does not claim there are no templates while they load", () => {
    getAll.mockReturnValue({ isSuccess: false, data: undefined });
    render(<SessionsPage />);
    expect(screen.queryByText("Create a template first.")).toBeNull();
  });
});

describe("in another language", () => {
  const push = { ...archived, name: "Push", archivedAt: null };
  const ended = (change: object) => ({
    id: "e",
    templateName: "Push",
    startTime: "2026-12-01T12:00:00.000Z",
    durationMinutes: 42,
    status: "Completed",
    ...change,
  });

  beforeEach(() => {
    Object.assign(mocks, { auth: "authenticated", current: null, history: [], startingId: null });
    getAll.mockReturnValue({ isSuccess: true, data: [push, { ...push, id: "other" }] });
  });

  it.each([
    ["loading", { auth: "loading" }],
    ["signed out", { auth: "unauthenticated" }],
    ["empty", {}],
    [
      "full",
      {
        current: { id: "c", templateName: "Push" },
        startingId: "other",
        history: [ended({}), ended({ id: "f", durationMinutes: null, templateName: null })],
      },
    ],
  ])("has no text outside the messages when %s", (_name, state) => {
    Object.assign(mocks, state);
    render(<SessionsPage />, { wrapper: Marked });
    expect(untranslatedText(["Push", "Dec 1, 2026"])).toEqual([]);
  });

  it("translates the status, the date and a missing name", () => {
    mocks.history = [
      ended({}),
      ended({ id: "f", status: "Partial", templateName: null }),
      ended({ id: "g", status: "Active" }),
    ];
    render(<SessionsPage />, { wrapper: Portuguese });
    expect(screen.getAllByRole("button", { name: /42 min/ }).map((row) => row.textContent)).toEqual([
      "Push01/12/202642 minConcluído",
      "Treino01/12/202642 minParcial",
      "Push01/12/202642 minAtivo",
    ]);
  });

  it("names an Active workout that has no name", () => {
    mocks.current = { id: "c", templateName: null };
    render(<SessionsPage />, { wrapper: Portuguese });
    expect(screen.getByText("Treino. Se começares outro treino, este termina.")).toBeVisible();
  });

  it("keeps the English dates and labels", () => {
    mocks.history = [ended({ templateName: null })];
    render(<SessionsPage />);
    expect(screen.getByRole("button", { name: /42 min/ })).toHaveTextContent(
      "WorkoutDec 1, 202642 minCompleted"
    );
    expect(screen.getAllByText("0 exercise occurrences")).toHaveLength(2);
  });
});
