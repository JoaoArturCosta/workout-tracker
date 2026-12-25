import { act, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { FeedbackDrafts } from "@/components/reviews/feedback-drafts";
import { toast } from "@/components/ui/toast";
import { refuse, renderWithApi, type Handlers } from "@/test/api";
import { down, NO_DAY, NO_TARGETS } from "@/test/checkins";
import { Marked, pageText, Portuguese, untranslatedText } from "@/test/locale";
import { reviewedClient, reviewHandlers } from "@/test/reviews";
import ReviewPage from "./review";

const auth = vi.hoisted(() => ({ session: {} as object }));
vi.mock("@/lib/session-client", () => ({
  signIn: vi.fn(async () => true),
  useSession: () => auth.session,
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    to,
    params = {},
    search = {},
    ...props
  }: {
    children: React.ReactNode;
    to: string;
    params?: Record<string, string>;
    search?: Record<string, string>;
  }) => {
    const path = to.replace(/\$(\w+)/g, (_, name: string) => params[name]);
    const query = new URLSearchParams(search).toString();
    return <a {...props} href={query ? `${path}?${query}` : path}>{children}</a>;
  },
}));

beforeEach(() => {
  toast.dismiss();
  auth.session = { status: "authenticated", data: { user: { id: "me" } } };
});

const NO_ANSWERS = {
  adherence: 8, hunger: 4, sleepQuality: 7, energy: 6, stress: 0, drive: 9, summary: null,
};
const set = (setNumber: number, externalLoadKg: number, actualReps: number) => ({
  setNumber, externalLoadKg, actualReps, actualSeconds: null, rpe: null,
});

/** Coached since Thursday 7 January. It is Wednesday 3 February, and Monday starts a week. */
function ines() {
  const client = reviewedClient({
    startDate: "2027-01-07",
    targets: { ...NO_TARGETS, caloriesKcal: 2100, steps: 9000, workoutsWeek: 3 },
    workouts: 2,
  });
  client.days.set("2027-01-19", { ...NO_DAY, weightKg: 81, caloriesKcal: 2050, steps: 7000 });
  client.days.set("2027-01-25", { ...NO_DAY, weightKg: 80.25, caloriesKcal: 2200, steps: 8000 });
  client.days.set("2027-01-26", { ...NO_DAY, weightKg: 80.75, cardioMinutes: 0 });
  client.weeklies.set("2027-01-18", { ...NO_ANSWERS, adherence: 5 });
  client.weeklies.set("2027-01-25", { ...NO_ANSWERS, summary: "Semana calma" });
  client.workouts.push(
    {
      id: "w2", templateId: "t", templateName: "A", status: "Partial",
      localDate: "2027-01-26", weekStart: "2027-01-25",
      exercises: [{ exerciseId: "squat", name: "Agachamento", mode: "Reps", sets: [set(1, 82.5, 8), set(2, 82.5, 7)] }],
    },
    {
      id: "w1", templateId: "t", templateName: "A", status: "Completed",
      localDate: "2027-01-19", weekStart: "2027-01-18",
      exercises: [
        { exerciseId: "squat", name: "Agachamento", mode: "Reps", sets: [set(1, 80, 8)] },
        { exerciseId: "press", name: "Prensa", mode: "Reps", sets: [set(1, 140, 10)] },
      ],
    }
  );
  return client;
}

const open = (
  client = ines(),
  {
    weekStart = "2027-01-25",
    handlers = {},
    ...options
  }: { weekStart?: string; handlers?: Handlers } & Parameters<typeof renderWithApi>[2] = {}
) =>
  renderWithApi(
    <FeedbackDrafts><ReviewPage clientId="c-ines" weekStart={weekStart} /></FeedbackDrafts>,
    { ...reviewHandlers({ "c-ines": client }), ...handlers },
    options
  );
const table = (name: string) => screen.findByRole("table", { name });
/** The cells of the row that starts with `name`, without their spaces. */
const row = async (tableName: string, name: string | RegExp) => {
  const header = within(await table(tableName)).getByRole("rowheader", { name });
  return within(header.closest('[role="row"]') as HTMLElement)
    .getAllByRole("cell")
    .map(({ textContent }) => textContent?.trim());
};

describe("the week that a coach reviews", () => {
  it("shows the numbers of the answer, and works out none that the server gives", async () => {
    const client = ines();
    open(client, {
      handlers: {
        "coach.reviews.week": () => {
          const answer = client.reviewWeek("2027-01-25");
          // Not what the two averages would give.
          answer.week.summary.weightChangeKg = -0.49;
          answer.week.summary.averages.caloriesKcal = { average: 2203, days: 6 };
          answer.week.summary.fromTarget.caloriesKcal = 104;
          return answer;
        },
      },
    });
    expect(await row("This week", /^Weight \(kg\)/)).toEqual(["80.50", "81.00", "-0.49", "—", ""]);
    expect(await row("This week", /^Calories/)).toEqual(["2203", "2050", "+153", "2100", "+104"]);
  });

  it("says on how many days an average stands, and which totals are below the target", async () => {
    open();
    expect(await row("This week", "Weight (kg) 2 of 7 days")).toHaveLength(5);
    expect(await row("This week", /^Steps/)).toEqual(["8000", "7000", "+1000", "9000", "1000 below"]);
    expect(await row("This week", /^Workouts/)).toEqual(["2", "2", "0", "3", "1 below"]);
    // Nobody set a target for it, and a zero is an answer.
    expect(await row("This week", /^Cardio/)).toEqual(["0", "—", "", "—", ""]);
  });

  it("says how the weight change was worked out, if there is one", async () => {
    const note = "The weight change comes from the exact averages, before they are rounded.";
    const { unmount } = open();
    const weight = within(await table("This week")).getByRole("rowheader", { name: /^Weight/ });
    // Right under it, and not a number to read as one of the rows.
    expect(weight.closest('[role="row"]')!.nextElementSibling).toHaveTextContent(note);
    unmount();
    const client = ines();
    client.days.delete("2027-01-19");
    open(client);
    await table("This week");
    expect(screen.queryByText(note)).toBeNull();
  });

  it("says when the client last changed something, to the minute", async () => {
    const client = ines();
    const changedAt = new Date("2027-02-02T17:05:09");
    open(client, {
      handlers: {
        "coach.reviews.week": () => {
          const answer = client.reviewWeek("2027-01-25");
          return { ...answer, week: { ...answer.week, changedAt } };
        },
      },
    });
    expect(await screen.findByText(/^Last changed on Feb 2, 2027 at 5:05\sPM$/)).toBeVisible();
  });

  it("gives no verdict on a week that can still change", async () => {
    open(ines(), { weekStart: "2027-02-01" });
    expect(await row("This week", /^Workouts/)).toEqual(["2", "2", "0", "3", ""]);
    expect(screen.queryByText(/below/)).toBeNull();
  });

  it("puts the scores of the week before beside those of this one", async () => {
    open();
    const score = (await screen.findByText("Adherence to the plan")).parentElement;
    expect(score).toHaveTextContent(/8\s*last week 5/);
    expect(screen.getByText("Stress").parentElement).toHaveTextContent(/0\s*last week 0/);
    expect(screen.getByText("Semana calma")).toBeVisible();
  });

  it("lists the seven days, with a dash where nothing was entered", async () => {
    open();
    const days = await table("Days");
    expect(within(days).getAllByRole("rowheader")).toHaveLength(7);
    const cells = await row("Days", "Monday, January 25");
    expect(cells[0]).toContain("80.25 kg");
    expect(cells[2]).toContain("—");
    expect((await row("Days", "Tuesday, January 26"))[7]).toContain("0 min");
  });

  it("leaves out the days before the coaching started", async () => {
    const client = ines();
    client.days.set("2027-01-08", { ...NO_DAY, steps: 1234 });
    open(client, { weekStart: "2027-01-04" });
    const names = within(await table("Days")).getAllByRole("rowheader");
    expect(names).toHaveLength(4);
    expect(names[0]).toHaveAccessibleName("Thursday, January 7");
    expect(screen.getByText("The coaching started on Jan 7, 2027, so this week counts from that day.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Week before" })).toBeDisabled();
  });

  it("compares the sets of the two weeks", async () => {
    open();
    const cells = await row("Training", "Agachamento");
    expect(cells).toEqual([
      expect.stringMatching(/82\.5 × 8\s*82\.5 × 7$/),
      expect.stringMatching(/80 × 8$/),
    ]);
    expect((await row("Training", "Prensa"))[0]).toContain("Not done");
    expect(screen.getByText("Jan 26 (Partial)")).toBeVisible();
  });

  it("links each of the last weeks to its review", async () => {
    const client = ines();
    client.saveDraft({ clientId: "c-ines", weekStart: "2027-01-25", was: "", text: "Boa" });
    open(client);
    const weeks = await table("Last eight weeks");
    expect(within(weeks).getAllByRole("rowheader")).toHaveLength(4);
    expect(within(weeks).getByRole("link", { name: "Jan 18" })).toHaveAttribute(
      "href",
      "/coach/clients/c-ines/weeks/2027-01-18"
    );
    expect(await row("Last eight weeks", "Jan 25")).toEqual(["80.50", "2200", "8000", "2", "Draft"]);
    expect(await row("Last eight weeks", "Jan 18")).toEqual(["81.00", "2050", "7000", "2", "Not reviewed"]);
  });

  it("leads to the weeks beside it, the client, their next targets and their programme", async () => {
    open();
    await table("Days");
    const target = (name: string | RegExp) =>
      screen.getByRole("link", { name }).getAttribute("href");
    expect(target("Week before")).toBe("/coach/clients/c-ines/weeks/2027-01-18");
    expect(target("Week after")).toBe("/coach/clients/c-ines/weeks/2027-02-01");
    expect(target("Ines Fictícia")).toBe("/coach/clients/c-ines");
    expect(target("Targets from Feb 1, 2027")).toBe(
      "/coach/clients/c-ines?tab=profile&targets=2027-02-01"
    );
    expect(target("Programme")).toBe("/coach/clients/c-ines?tab=programme");
  });

  it("offers no targets for a week that has passed", async () => {
    open(ines(), { weekStart: "2027-01-11" });
    expect(await screen.findByRole("link", { name: "Targets from Feb 1, 2027" })).toBeVisible();
  });
});

describe("the feedback beside the week", () => {
  it("shows what the client reads about the week before, and never as this week's", async () => {
    const client = ines();
    client.mark({
      clientId: "c-ines", weekStart: "2027-01-18", was: "", text: "Dorme mais",
      version: client.reviewWeek("2027-01-18").version,
    });
    open(client);
    const last = await screen.findByRole("region", { name: "Feedback on the week before" });
    expect(last).toHaveTextContent("Dorme mais");
  });

  it("says when the week was marked, and that something has changed since", async () => {
    const client = ines();
    client.mark({
      clientId: "c-ines", weekStart: "2027-01-25", was: "", text: "Boa semana",
      version: client.reviewWeek("2027-01-25").version,
    });
    const { queryClient } = open(client);
    expect(await screen.findByText("Boa semana")).toBeVisible();
    expect(screen.getByText("You marked this week on Feb 3, 2027.")).toBeVisible();
    expect(screen.queryByText(/has changed since/)).toBeNull();
    client.days.set("2027-01-27", { ...NO_DAY, steps: 100 });
    await act(() => queryClient.refetchQueries());
    expect(
      await screen.findByText("Something in this week or the one before has changed since you marked it.")
    ).toBeVisible();
  });

  it("cannot be marked before the week has ended, and says when that is", async () => {
    open(ines(), { weekStart: "2027-02-01" });
    expect(await screen.findByRole("button", { name: "Mark as reviewed" })).toBeDisabled();
    expect(screen.getByText("This week ends on Feb 7, 2027. You can mark it after that day.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Week after" })).toBeDisabled();
  });
});

describe("a week without its numbers", () => {
  it("says that nothing was entered", async () => {
    open(reviewedClient({ startDate: "2027-01-07" }));
    expect(await screen.findByText("Your client entered nothing in this week.")).toBeVisible();
    expect(screen.queryByRole("table", { name: "Days" })).toBeNull();
    expect(screen.queryByRole("table", { name: "Training" })).toBeNull();
  });

  it.each(["2026-12-01", "2027-02-08"])("says that %s is not theirs", async (weekStart) => {
    open(ines(), { weekStart });
    expect(await screen.findByText("The coaching does not cover this week.")).toBeVisible();
    expect(screen.getByRole("link", { name: "Ines Fictícia" })).toBeVisible();
  });

  it("says the same of an address that is no date", async () => {
    open(ines(), {
      weekStart: "soon",
      handlers: { "coach.reviews.week": () => refuse(400, "BAD_REQUEST") },
    });
    expect(await screen.findByText("The coaching does not cover this week.")).toBeVisible();
  });

  it("shows nothing of someone who is not their client", async () => {
    open(ines(), {
      handlers: {
        "coach.clients.get": () => refuse(404, "CLIENT_NOT_FOUND"),
        "coach.reviews.week": () => refuse(404, "CLIENT_NOT_FOUND"),
      },
    });
    expect(await screen.findByText(/^This person is not your client/)).toBeVisible();
    expect(screen.queryByRole("heading")).toBeNull();
  });

  it("shows nothing any more once the coaching has ended", async () => {
    const client = ines();
    let ended = false;
    const { queryClient } = open(client, {
      handlers: {
        "coach.reviews.week": () =>
          ended ? refuse(404, "CLIENT_NOT_FOUND") : client.reviewWeek("2027-01-25"),
      },
    });
    await table("Days");
    ended = true;
    await act(() => queryClient.refetchQueries());
    await waitFor(() => expect(screen.queryByRole("table")).toBeNull());
    expect(pageText()).not.toContain("Ines");
  });

  it("can be read again after a failure", async () => {
    open(ines(), { handlers: { "coach.reviews.week": down } });
    expect(await screen.findByText("Could not load this week.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Try again" })).toBeVisible();
  });

  it("asks a visitor to sign in, and reads nothing", () => {
    auth.session = { status: "unauthenticated", reason: "signed-out", data: null };
    const { request } = open();
    expect(screen.getByText("Sign in to see this week.")).toBeVisible();
    expect(request).not.toHaveBeenCalled();
  });
});

describe("the text of the page", () => {
  it("is in Portuguese", async () => {
    open(ines(), { wrapper: Portuguese });
    expect(await row("Esta semana", /^Peso/)).toEqual(["80,50", "81,00", "-0,5", "—", ""]);
    expect(await row("Esta semana", /^Passos/)).toContain("1000 abaixo");
    // On a phone each value of a day has its name above it, with little room.
    const monday = await row("Dias", /segunda/);
    expect(monday[3]).toMatch(/^Hidratos(?! de)/);
    expect(
      within(await table("Dias")).getByRole("columnheader", { name: "Hidratos de carbono" })
    ).toBeInTheDocument();
  });

  it("comes from the messages", async () => {
    const client = ines();
    client.mark({
      clientId: "c-ines", weekStart: "2027-01-18", was: "", text: "Dorme mais",
      version: client.reviewWeek("2027-01-18").version,
    });
    open(client, { wrapper: Marked });
    await screen.findByText("Semana calma");
    expect(
      untranslatedText([
        "Semana calma", "Dorme mais", "Ines Fictícia", "Agachamento", "Prensa",
        ...["Mon", "Tues", "Wednes", "Thurs", "Fri", "Satur", "Sun"].map((day) => `${day}day, January`),
        ...["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun", "Jan"],
      ])
    ).toEqual([]);
  });
});
