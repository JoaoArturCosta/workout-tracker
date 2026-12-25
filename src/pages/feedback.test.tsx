import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";

import { addDays } from "@/lib/coaching/weeks";
import { formatDate, formatPlainRange } from "@/lib/i18n/format";
import { renderWithApi, type Handlers } from "@/test/api";
import { ownReview as review } from "@/test/feedback";
import { Marked, Portuguese, untranslatedText } from "@/test/locale";
import FeedbackPage from "./feedback";

const auth = vi.hoisted(() => ({ session: {} as object }));
vi.mock("@/lib/session-client", () => ({ signIn: vi.fn(), useSession: () => auth.session }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => <a href={to}>{children}</a>,
}));

beforeEach(() => {
  auth.session = { status: "authenticated", data: { user: { id: "me" } } };
});

/** `count` marked weeks, twelve in an answer as the server gives them. */
const server = (reviews: ReturnType<typeof review>[]): Handlers => ({
  "checkin.reviews": ({ date }: { date: string | null }) => {
    const rest = reviews.filter(({ weekStart }) => date === null || weekStart <= date);
    return {
      reviews: rest.slice(0, 12),
      earlier: rest.at(12)?.weekStart ?? null,
      latest: reviews[0] ?? null,
      newCount: 0,
    };
  },
});
const open = (
  reviews: ReturnType<typeof review>[],
  options?: Parameters<typeof renderWithApi>[2]
) => renderWithApi(<FeedbackPage />, server(reviews), options);
const weeks = () => screen.findAllByRole("article");

it("shows each week with its whole text, who wrote it and when", async () => {
  open([
    review({ isNew: true, canChange: true, feedback: "First line.\n\nLast line." }),
    review({ weekStart: "2027-01-18", feedback: null, coachName: "Olga Fictícia" }),
  ]);
  const [first, second] = await weeks();
  expect(within(first).getByRole("heading")).toHaveTextContent("Week of Jan 25 – 31, 2027");
  expect(first).toHaveTextContent("Rui Fictício");
  expect(first).toHaveTextContent("Feb 1, 2027");
  expect(within(first).getByText("New")).toBeVisible();
  expect(within(first).getByText(/First line/)).toHaveClass("whitespace-pre-wrap");
  expect(within(first).getByText(/First line/).className).not.toMatch(/clamp/);
  expect(within(first).getByRole("link", { name: "Open check-in" })).toHaveAttribute(
    "href",
    "/check-in"
  );
  expect(second).toHaveTextContent("Olga Fictícia");
  expect(second).toHaveTextContent("Your coach reviewed this week and left no comment.");
  expect(within(second).queryByText("New")).toBeNull();
  expect(within(second).queryByRole("link")).toBeNull();
});

it("shows older weeks twelve at a time, each once", async () => {
  const starts = Array.from({ length: 26 }, (_, back) => addDays("2027-01-25", -7 * back));
  open(starts.map((weekStart, at) => review({ weekStart, feedback: `Text ${at}.` })));
  expect(await weeks()).toHaveLength(12);
  const earlier = () => screen.getByRole("button", { name: "Earlier weeks" });
  await userEvent.click(earlier());
  await waitFor(async () => expect(await weeks()).toHaveLength(24));
  await userEvent.click(earlier());
  await waitFor(async () => expect(await weeks()).toHaveLength(26));
  expect(screen.queryByRole("button", { name: "Earlier weeks" })).toBeNull();
  expect((await weeks()).map((one) => one.textContent!.match(/Text \d+/)![0])).toEqual(
    starts.map((_, at) => `Text ${at}`)
  );
});

it("leaves out no week when a newer one arrives while older ones are open", async () => {
  const reviews = Array.from({ length: 20 }, (_, back) =>
    review({ weekStart: addDays("2027-01-25", -7 * back), feedback: `Text ${back}.` })
  );
  open(reviews);
  await weeks();
  await userEvent.click(screen.getByRole("button", { name: "Earlier weeks" }));
  await waitFor(async () => expect(await weeks()).toHaveLength(20));
  reviews.unshift(review({ weekStart: "2027-02-01", feedback: "Text of the new one." }));
  act(() => void window.dispatchEvent(new Event("visibilitychange")));
  await waitFor(async () => expect(await weeks()).toHaveLength(21));
});

it("says that there is none yet", async () => {
  open([]);
  expect(await screen.findByText("You have no feedback from a coach yet.")).toBeVisible();
});

it("does not look like none when it could not be read", async () => {
  renderWithApi(<FeedbackPage />, {
    "checkin.reviews": () => {
      throw new Error("down");
    },
  });
  expect(await screen.findByText("Could not load your feedback.")).toBeVisible();
  expect(screen.queryByText(/no feedback/)).toBeNull();
});

it("asks a visitor to sign in, and reads nothing", () => {
  auth.session = { status: "unauthenticated", reason: "signed-out", data: null };
  const { request } = open([]);
  expect(screen.getByText("Sign in to read your feedback.")).toBeVisible();
  expect(request).not.toHaveBeenCalled();
});

it("keeps nothing in memory after the page is left", async () => {
  const { queryClient, show } = open([review()]);
  await weeks();
  show(null);
  await waitFor(() => expect(queryClient.getQueryCache().getAll()).toEqual([]));
});

it("has no text outside the messages", async () => {
  open([review({ isNew: true, canChange: true }), review({ weekStart: "2027-01-18", feedback: null })], {
    wrapper: Marked,
  });
  await weeks();
  const data = [
    "Good week. Drink more water.",
    "Rui Fictício",
    formatDate("en", new Date(review().reviewedAt)),
    formatPlainRange("en", "2027-01-25", "2027-01-31"),
    formatPlainRange("en", "2027-01-18", "2027-01-24"),
  ];
  expect(untranslatedText(data)).toEqual([]);
});

it("is Portuguese in Portuguese", async () => {
  open([review({ isNew: true, canChange: true })], { wrapper: Portuguese });
  const [first] = await weeks();
  expect(first).toHaveTextContent("O teu treinador reabriu esta semana.");
  expect(within(first).getByText("Novo")).toBeVisible();
  expect(screen.getByText("O que os teus treinadores te disseram sobre as tuas semanas.")).toBeVisible();
});
