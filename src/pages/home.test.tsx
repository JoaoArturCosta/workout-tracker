import { act, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithApi } from "@/test/api";
import { checkinServer } from "@/test/checkins";
import { ownReview } from "@/test/feedback";
import { Marked, Portuguese, untranslatedText } from "@/test/locale";
import HomePage from "./home";

const auth = vi.hoisted(() => ({ session: {} as object }));
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
  Link: ({ children }: { children: React.ReactNode }) => <a href="#">{children}</a>,
}));
vi.mock("@/lib/session-client", () => ({
  signIn: vi.fn(),
  useSession: () => auth.session,
}));
vi.mock("@/hooks/use-start-workout", () => ({
  useStartWorkout: () => ({ startWorkout: vi.fn(), canStart: true, startingId: null }),
}));
vi.mock("@/components/sessions/stored-workouts", () => ({ StoredWorkouts: () => null }));

beforeEach(() => {
  auth.session = {
    status: "authenticated",
    data: { user: { id: "me", name: "Vera Verify" } },
  };
});

const groups = ["chest", "back", "shoulders", "arms", "legs", "core"];
const statuses = ["Completed", "Partial"];
const full = {
  "template.getAll": () =>
    [0, 2, 4].map((at) => ({
      id: `t${at}`,
      name: "Xpto",
      dayNumber: 1,
      template_exercises: [...groups.slice(at, at + 2), "chest"].map((muscleGroup) => ({
        exercise: { muscleGroup },
      })),
    })),
  "session.getHistory": () =>
    statuses.map((status) => ({
      id: status,
      templateName: null,
      templateDayNumber: 3,
      startTime: "2026-12-01T12:00:00.000Z",
      durationMinutes: 42,
      status,
    })),
  "checkin.latestWeight": (): object | null => ({ date: "2026-12-01", weightKg: 81.5 }),
  "checkin.reviews": () => ({ reviews: [], earlier: null, latest: null, newCount: 0 }),
  "progress.getSessionHistory": () => [{ durationMinutes: 42, stats: { totalVolume: 600 } }],
};
const empty = {
  ...Object.fromEntries(Object.keys(full).map((path) => [path, () => []])),
  "checkin.latestWeight": () => null,
  "checkin.reviews": () => ({ reviews: [], earlier: null, latest: null, newCount: 0 }),
};
const failing = Object.fromEntries(
  Object.keys(full).map((path) => [
    path,
    () => {
      throw new Error("down");
    },
  ])
);

describe("Home has no text outside the messages", () => {
  // The user's name, the template's name and the date.
  const data = ["Vera", "Xpto", "Dec 1, 2026"];

  it.each([
    ["with workouts", full, "⟦Recent Activity⟧"],
    ["without anything", empty, "⟦No templates yet⟧"],
    ["when every read fails", failing, "⟦Could not load your recent activity.⟧"],
  ])("%s", async (_, handlers, shown) => {
    renderWithApi(<HomePage />, handlers, { wrapper: Marked });
    expect(await screen.findByText(shown)).toBeVisible();
    await waitFor(() => expect(untranslatedText(data)).toEqual([]));
  });

  it.each(["signed-out", "unreachable"])("while %s", (reason) => {
    auth.session = { status: "unauthenticated", reason, data: null };
    renderWithApi(<HomePage />, empty, { wrapper: Marked });
    expect(document.body).toHaveTextContent("⟦");
    expect(untranslatedText()).toEqual([]);
  });
});

it("writes numbers and dates the Portuguese way", async () => {
  renderWithApi(<HomePage />, full, { wrapper: Portuguese });
  expect(await screen.findByText("81,5 kg")).toBeVisible();
  expect(screen.getByText("Peso corporal a 01/12/2026")).toBeVisible();
  expect(await screen.findAllByText("01/12/2026")).toHaveLength(2);
  expect(screen.getByText("Concluído")).toBeVisible();
  expect(screen.getByText("ombros")).toBeVisible();
});

describe("the latest weight", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2027-02-03T23:58:00"));
  });
  afterEach(() => vi.useRealTimers());
  const open = (latest: () => object | null) =>
    renderWithApi(<HomePage />, { ...full, "checkin.latestWeight": latest });

  it("has its date when that is not today, also once today is over", async () => {
    open(() => ({ date: "2027-02-03", weightKg: 80.25 }));
    expect(await screen.findByText("80.25 kg")).toBeVisible();
    expect(screen.getByText("Body weight")).toBeVisible();
    vi.setSystemTime(new Date("2027-02-04T07:00:00"));
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    expect(screen.getByText("Body weight on Feb 3, 2027")).toBeVisible();
  });

  it("is not there for someone who never logged one", async () => {
    open(() => null);
    expect(await screen.findByText("No data")).toBeVisible();
    expect(screen.getByText("Body weight")).toBeVisible();
  });

  it("does not look like none when it could not be read", async () => {
    open(() => {
      throw new Error("down");
    });
    expect(await screen.findByText("Current Weight")).toBeVisible();
    await waitFor(() => expect(screen.getByText("—")).toBeVisible());
    expect(screen.queryByText("No data")).toBeNull();
  });
});

it("shows a person's coach, and nothing of coaching to one without", async () => {
  const relationship = {
    relationshipId: "r",
    coachName: "Rui Fictício",
    startDate: "2027-02-01",
    checkinWeekday: 1,
  };
  const { unmount } = renderWithApi(<HomePage />, {
    ...full,
    ...checkinServer().handlers(),
    "coaching.status": () => ({ coach: null, relationship }),
  });
  expect(await screen.findByText("Rui Fictício")).toBeVisible();
  expect(await screen.findByText("You have not logged today yet.")).toBeVisible();
  unmount();
  renderWithApi(<HomePage />, {
    ...full,
    "coaching.status": () => ({ coach: null, relationship: null }),
  });
  expect(await screen.findByText("Recent Activity")).toBeVisible();
  expect(screen.queryByText("Your coach")).toBeNull();
  expect(screen.queryByText("Your check-in")).toBeNull();
});

it("shows new feedback above the other cards, also to one whose coaching ended", async () => {
  const relationship = {
    relationshipId: "r",
    coachName: "Rui Fictício",
    startDate: "2027-02-01",
    checkinWeekday: 1,
  };
  const latest = ownReview({ isNew: true, coachName: "Olga Fictícia" });
  const published = () => ({ reviews: [latest], earlier: null, latest, newCount: 1 });
  const { unmount } = renderWithApi(<HomePage />, {
    ...full,
    ...checkinServer().handlers(),
    "checkin.reviews": published,
    "coaching.status": () => ({ coach: null, relationship }),
  });
  await screen.findByText("Feedback from Olga Fictícia");
  await screen.findByText("Your check-in");
  await screen.findByText("Your coach");
  const cards = ["Feedback from Olga Fictícia", "Your check-in", "Your coach"];
  const titles = screen.getAllByRole("heading", { level: 2 }).map((title) => title.textContent!);
  expect(titles.filter((title) => cards.includes(title))).toEqual(cards);
  unmount();
  renderWithApi(<HomePage />, {
    ...full,
    "checkin.reviews": published,
    "coaching.status": () => ({ coach: null, relationship: null }),
  });
  expect(await screen.findByText("Feedback from Olga Fictícia")).toBeVisible();
  expect(screen.queryByText("Your coach")).toBeNull();
});

describe("signed out after the account was deleted", () => {
  const sentence = "Your account was deleted, and this device removes what it stored about you.";
  afterEach(() => window.sessionStorage.clear());

  it.each(["signed-out", "unreachable"])("says why, also when %s", (reason) => {
    auth.session = { status: "unauthenticated", reason, data: null };
    const { show } = renderWithApi(<HomePage />, {});
    expect(screen.queryByText(sentence)).toBeNull();
    window.sessionStorage.setItem("account-deleted", "someone");
    show(<HomePage key="again" />);
    expect(screen.getByText(sentence)).toBeVisible();
  });

  it("keeps nothing of the feedback once the account is gone", async () => {
    const latest = ownReview({ isNew: true, coachName: "Olga Fictícia" });
    const view = renderWithApi(<HomePage />, {
      ...full,
      "checkin.reviews": () => ({ reviews: [latest], earlier: null, latest, newCount: 1 }),
    });
    const cached = () =>
      view.queryClient.getQueryCache().findAll({ queryKey: [["checkin", "reviews"]] });
    await screen.findByText("Feedback from Olga Fictícia");
    expect(cached()).toHaveLength(1);
    auth.session = { status: "unauthenticated", reason: "signed-out", data: null };
    view.show(<HomePage key="again" />);
    expect(screen.queryByText("Feedback from Olga Fictícia")).toBeNull();
    await waitFor(() => expect(cached()).toEqual([]));
  });

  it("says nothing about it to someone who is signed in", async () => {
    window.sessionStorage.setItem("account-deleted", "someone");
    renderWithApi(<HomePage />, empty);
    expect(await screen.findByText("No data")).toBeVisible();
    expect(screen.queryByText(sentence)).toBeNull();
  });
});
