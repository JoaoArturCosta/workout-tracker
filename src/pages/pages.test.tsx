import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { CheckinDrafts } from "@/components/checkins/drafts";
import { toast } from "@/components/ui/toast";
import { TEMPLATE_NAME_MAX } from "@/lib/schemas";
import { refuse, renderWithApi } from "@/test/api";
import { checkinServer } from "@/test/checkins";
import { English, Portuguese } from "@/test/locale";
import CheckInPage from "./check-in";
import HomePage from "./home";
import ProgressPage from "./progress";
import SessionsPage from "./sessions";
import TemplatesPage from "./templates";

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => vi.fn(),
  Link: ({ children }: { children: React.ReactNode }) => <a href="#">{children}</a>,
}));
vi.mock("@/lib/session-client", () => ({
  signIn: vi.fn(),
  useSession: () => ({ status: "authenticated", data: { user: { id: "me", name: "Vera" } } }),
}));
vi.mock("@/hooks/use-start-workout", () => ({
  useStartWorkout: () => ({ startWorkout: vi.fn(), canStart: true, startingId: null }),
}));
vi.mock("@/components/sessions/stored-workouts", () => ({ StoredWorkouts: () => null }));

const fail = () => {
  throw new Error("down");
};
const failing = Object.fromEntries(
  [
    "template.getAll",
    "exercise.getAll",
    "session.getCurrent",
    "session.getHistory",
    "progress.getSessionHistory",
    "checkin.latestWeight",
    "checkin.reviews",
    "coaching.status",
    "progress.getPersonalRecords",
    "progress.getDurationSummary",
  ].map((path) => [path, fail])
);
const empty = {
  ...Object.fromEntries(Object.keys(failing).map((path) => [path, () => []])),
  "session.getCurrent": () => null,
  "checkin.latestWeight": () => null,
  "checkin.reviews": () => ({ reviews: [], earlier: null, latest: null, newCount: 0 }),
  "coaching.status": () => ({ coach: null, relationship: null }),
  "progress.getDurationSummary": () => ({ completedDurationSets: 0, totalActualSeconds: 0 }),
};

describe("a read that fails", () => {
  it.each([
    ["Home", <HomePage key="h" />, /No templates yet/, "Could not load your templates."],
    ["Workouts", <SessionsPage key="s" />, /No ended workouts yet/, "Could not load your workout history."],
    ["Progress", <ProgressPage key="p" />, /No ended workouts/, "Could not load your workout history."],
    ["Templates", <TemplatesPage key="t" />, /No templates for Day/, "Could not load your templates."],
  ])("does not look like an empty %s page", async (_name, page, claim, message) => {
    renderWithApi(page, failing);
    expect(await screen.findByText(message)).toBeVisible();
    expect(screen.queryByText(claim)).toBeNull();
  });

  it("does not leave Home loading its weekly numbers forever", async () => {
    renderWithApi(<HomePage />, failing);
    expect(await screen.findByText("Could not load your weekly numbers.")).toBeVisible();
  });

  it("does not show 0 on Progress", async () => {
    renderWithApi(<ProgressPage />, failing);
    await screen.findByText("Could not load your workout history.");
    expect(screen.queryByText("0")).toBeNull();
  });
});

it("Home asks for the workouts of this week, not the last seven", async () => {
  const { request } = renderWithApi(<HomePage />, empty);
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith("progress.getSessionHistory", {
      timeframe: "week",
      limit: 50,
    })
  );
});

it("Progress lists the history of the chosen timeframe", async () => {
  const user = userEvent.setup();
  const old = {
    id: "old",
    templateName: "Last spring",
    startTime: "2026-04-01T08:00:00.000Z",
    status: "Completed",
    stats: { totalVolume: 0, durationSetCount: 0, totalActualSeconds: 0 },
  };
  renderWithApi(<ProgressPage />, {
    ...empty,
    "progress.getSessionHistory": ({ timeframe }: { timeframe: string }) =>
      timeframe === "all" ? [old] : [],
  });
  expect(await screen.findByText("No ended workouts in this timeframe.")).toBeVisible();
  await user.click(screen.getByRole("combobox", { name: "Timeframe" }));
  await user.click(await screen.findByRole("option", { name: "All time" }));
  expect(await screen.findByText("Last spring")).toBeVisible();
});

it.each([
  [50, "50"],
  [51, "50+"],
])("Progress counts %i ended workouts as %s", async (count, shown) => {
  renderWithApi(<ProgressPage />, {
    ...empty,
    "progress.getSessionHistory": () =>
      Array.from({ length: count }, (_, index) => ({
        id: `w${index}`,
        templateName: "Push",
        startTime: "2026-12-01T08:00:00.000Z",
        status: "Completed",
        stats: { totalVolume: 0, durationSetCount: 0, totalActualSeconds: 0 },
      })),
  });
  expect(await screen.findByText(shown)).toBeVisible();
  expect(screen.getAllByText("Push")).toHaveLength(50);
});

describe("the weight on Home", () => {
  const relationship = {
    relationshipId: "r",
    coachName: "Rui Fictício",
    startDate: "2027-02-01",
    checkinWeekday: 1,
  };
  const progress = <CheckinDrafts><ProgressPage /></CheckinDrafts>;
  const checkIn = <CheckinDrafts><CheckInPage /></CheckinDrafts>;
  const home = <CheckinDrafts><HomePage /></CheckinDrafts>;

  it.each([
    ["Progress, without a coach", progress, null, "Save"],
    ["the check-in, with one", checkIn, relationship, /^Save /],
  ])("is the new one right after it was saved on %s", async (_, page, relationship, button) => {
    const user = userEvent.setup();
    const { show } = renderWithApi(home, {
      ...empty,
      ...checkinServer().handlers(),
      "coaching.status": () => ({ coach: null, relationship }),
    });
    expect(await screen.findByText("No data")).toBeVisible();
    show(page);
    await user.type(await screen.findByLabelText("Weight (kg)"), "81.5");
    await user.click(screen.getByRole("button", { name: button }));
    expect(await screen.findByText("Saved")).toBeVisible();
    show(home);
    expect(await screen.findByText("81.5 kg")).toBeVisible();
    toast.dismiss();
  });

  // The server saved it, and its answer got lost.
  it.each([
    ["Progress, without a coach", progress, null, "Save"],
    ["the check-in, with one", checkIn, relationship, /^Save /],
  ])("is the stored one after a save that seemed to fail on %s", async (_, page, relationship, button) => {
    const user = userEvent.setup();
    const handlers = checkinServer().handlers();
    const { show } = renderWithApi(home, {
      ...empty,
      ...handlers,
      "coaching.status": () => ({ coach: null, relationship }),
      "checkin.saveDay": (input: never) => {
        handlers["checkin.saveDay"](input);
        throw new Error("down");
      },
    });
    expect(await screen.findByText("No data")).toBeVisible();
    show(page);
    await user.type(await screen.findByLabelText("Weight (kg)"), "81.5");
    await user.click(screen.getByRole("button", { name: button }));
    expect(await screen.findByText(/^Can't reach the server/)).toBeVisible();
    show(home);
    expect(await screen.findByText("81.5 kg")).toBeVisible();
    toast.dismiss();
  });
});

it.each([
  ["English", English, "Duplicate", `${"N".repeat(43)} (Copy)`],
  ["Portuguese", Portuguese, "Duplicar", `${"N".repeat(42)} (cópia)`],
])("duplicates a template whose name is already as long as allowed, in %s", async (_language, wrapper, action, newName) => {
  const user = userEvent.setup();
  const template = {
    id: "t",
    name: "N".repeat(50),
    dayNumber: 1,
    archivedAt: null,
    template_exercises: [],
  };
  const { request } = renderWithApi(
    <TemplatesPage />,
    {
      ...empty,
      "template.getAll": () => [template],
      "template.duplicate": () => template,
    },
    { wrapper }
  );
  const card = (await screen.findByText(template.name)).closest<HTMLElement>('[data-slot="card"]')!;
  await user.click(within(card).getByRole("button", { name: action }));
  await waitFor(() =>
    expect(request).toHaveBeenCalledWith("template.duplicate", {
      id: "t",
      newDayNumber: 2,
      newName,
    })
  );
  expect(newName).toHaveLength(TEMPLATE_NAME_MAX);
});

it("does not show the server's own words when a template action fails", async () => {
  const user = userEvent.setup();
  renderWithApi(<TemplatesPage />, {
    ...empty,
    "template.getAll": () => [
      { id: "t", name: "Push", dayNumber: 1, archivedAt: null, template_exercises: [] },
    ],
    "template.archive": () => refuse(404, "NOT_FOUND", "select secret"),
  });
  await user.click(await screen.findByRole("button", { name: "Archive" }));
  expect(await screen.findByText("This template is not available.")).toBeVisible();
  expect(screen.queryByText(/secret/)).toBeNull();
});

it("does not show the server's own words when the templates fail to load", async () => {
  renderWithApi(<TemplatesPage />, {
    ...empty,
    "template.getAll": () => refuse(500, "INTERNAL_SERVER_ERROR", "Failed query: select secret"),
  });
  expect(await screen.findByText("Could not load your templates.")).toBeVisible();
  expect(document.body).not.toHaveTextContent(/secret|query/);
});
