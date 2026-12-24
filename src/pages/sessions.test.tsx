import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { render } from "@/test/locale";
import SessionsPage from "./sessions";

const { getAll } = vi.hoisted(() => ({ getAll: vi.fn() }));

vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }));
vi.mock("@/lib/session-client", () => ({
  signIn: vi.fn(),
  useSession: () => ({ status: "authenticated", data: { user: { id: "u" } } }),
}));
vi.mock("@/hooks/use-start-workout", () => ({
  useStartWorkout: () => ({ startWorkout: vi.fn(), canStart: true, startingId: null }),
}));
vi.mock("@/components/sessions/stored-workouts", () => ({
  StoredWorkouts: () => null,
}));
vi.mock("@/lib/trpc", () => ({
  api: {
    session: {
      getCurrent: { useQuery: () => ({ data: null }) },
      getHistory: { useQuery: () => ({ data: [] }) },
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
