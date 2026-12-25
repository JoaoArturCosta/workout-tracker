import { act, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { formatDate, formatPlainRange } from "@/lib/i18n/format";
import { renderWithApi, type Handlers } from "@/test/api";
import { ownReview as review } from "@/test/feedback";
import { Marked, Portuguese, untranslatedText } from "@/test/locale";
import { FeedbackCard } from "./feedback-card";

vi.mock("@/lib/session-client", () => ({
  useSession: () => ({ status: "authenticated", data: { user: { id: "me" } } }),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to, className }: {
    children: React.ReactNode;
    to: string;
    className?: string;
  }) => <a href={to} className={className}>{children}</a>,
}));

type Answer = { latest: ReturnType<typeof review> | null; newCount: number };
const open = (
  { latest, newCount }: Answer,
  handlers: Handlers = {},
  options?: Parameters<typeof renderWithApi>[2]
) =>
  renderWithApi(
    <FeedbackCard userId="me" />,
    {
      // Someone whose coaching ended still has what they were told.
      "coaching.status": () => ({ coach: null, relationship: null }),
      "checkin.reviews": () => ({
        reviews: latest ? [latest] : [],
        earlier: null,
        latest,
        newCount,
      }),
      ...handlers,
    },
    options
  );
const settled = (request: ReturnType<typeof open>["request"]) =>
  waitFor(() => expect(request).toHaveBeenCalledWith("checkin.reviews", { date: null }));

const setItem = vi.fn();
beforeEach(() => {
  setItem.mockReset();
  const storage = { getItem: () => null, setItem, removeItem: () => undefined };
  vi.stubGlobal("localStorage", storage);
  vi.stubGlobal("sessionStorage", storage);
});
afterEach(() => vi.unstubAllGlobals());

describe("the feedback card on home", () => {
  it("shows the newest text with its coach, its week and when it came", async () => {
    open({ latest: review({ isNew: true }), newCount: 1 });
    expect(
      await screen.findByRole("heading", { name: "Feedback from Rui Fictício" })
    ).toBeVisible();
    expect(screen.getByText("Good week. Drink more water.")).toHaveClass("line-clamp-3");
    expect(document.body).toHaveTextContent("Week of Jan 25 – 31, 2027");
    expect(document.body).toHaveTextContent("Feb 1, 2027");
    expect(screen.getByText("New")).toBeVisible();
    expect(screen.getByRole("link", { name: "Read feedback" })).toHaveAttribute(
      "href",
      "/feedback"
    );
    expect(screen.getAllByRole("link")).toHaveLength(1);
  });

  it("shows the text that came last, not the newest week", async () => {
    const latest = review({ weekStart: "2027-01-11", feedback: "Rest the knee.", isNew: true });
    const reviews = [review({ feedback: null, isNew: true }), latest];
    open({ latest, newCount: 2 }, {
      "checkin.reviews": () => ({ reviews, earlier: null, latest, newCount: 2 }),
    });
    expect(await screen.findByText("Rest the knee.")).toBeVisible();
    expect(document.body).toHaveTextContent("Week of Jan 11 – 17, 2027");
    expect(screen.queryByText(/left no comment/)).toBeNull();
  });

  it("says that the coach left no comment", async () => {
    open({ latest: review({ feedback: null, isNew: true }), newCount: 1 });
    expect(
      await screen.findByText("Your coach reviewed this week and left no comment.")
    ).toBeVisible();
  });

  it("says how many are new when it shows only one of them", async () => {
    open({ latest: review({ isNew: true }), newCount: 3 });
    expect(await screen.findByRole("link", { name: "Read feedback (3 new)" })).toHaveAttribute(
      "href",
      "/feedback"
    );
  });

  it("leads to the check-in for a week that was opened again", async () => {
    open({ latest: review({ isNew: true, canChange: true }), newCount: 1 });
    expect(await screen.findByText(/^Your coach opened this week again/)).toBeVisible();
    expect(screen.getByRole("link", { name: "Open check-in" })).toHaveAttribute(
      "href",
      "/check-in"
    );
  });

  it("says so of a week that was opened again also under the text of another one", async () => {
    const latest = review({ weekStart: "2027-01-11", feedback: "Rest the knee.", isNew: true });
    const opened = review({ feedback: null, isNew: true, canChange: true });
    const answer = (...reviews: ReturnType<typeof review>[]) => ({
      "checkin.reviews": () => ({ reviews, earlier: null, latest, newCount: 2 }),
    });
    const { unmount } = open({ latest, newCount: 2 }, answer(opened, latest));
    expect(await screen.findByText("Rest the knee.")).toBeVisible();
    // It names the week, because the card is about another one.
    expect(screen.getByText(/^Your coach opened the week of Jan 25 – 31, 2027 again/)).toBeVisible();
    expect(screen.getByRole("link", { name: "Open check-in" })).toHaveAttribute(
      "href",
      "/check-in"
    );
    unmount();
    // Not of one that was marked long ago, or that the client can no longer change.
    const old = { ...opened, isNew: false };
    const closed = { ...opened, canChange: false };
    open({ latest, newCount: 2 }, answer(old, closed, latest));
    expect(await screen.findByText("Rest the knee.")).toBeVisible();
    expect(screen.queryByText(/opened/)).toBeNull();
  });

  it("is one line once nothing is new", async () => {
    open({ latest: review(), newCount: 0 });
    expect(
      await screen.findByRole("link", { name: "Feedback from your coach" })
    ).toHaveAttribute("href", "/feedback");
    expect(screen.queryByRole("heading")).toBeNull();
    expect(screen.queryByText(/Good week/)).toBeNull();
  });

  it("is not there for someone who never had any", async () => {
    const { request } = open({ latest: null, newCount: 0 });
    await settled(request);
    await act(async () => {});
    expect(screen.queryByRole("link")).toBeNull();
    expect(document.body).not.toHaveTextContent(/feedback/i);
  });
});

describe("a read that fails", () => {
  const down = {
    "checkin.reviews": () => {
      throw new Error("down");
    },
  };

  it("says so to a person with a coach", async () => {
    open({ latest: null, newCount: 0 }, {
      ...down,
      "coaching.status": () => ({ coach: null, relationship: { relationshipId: "r" } }),
    });
    expect(await screen.findByText("Could not load your feedback.")).toBeVisible();
  });

  it("says nothing of coaching to one without", async () => {
    const { request } = open({ latest: null, newCount: 0 }, down);
    await settled(request);
    await act(async () => {});
    expect(document.body).not.toHaveTextContent(/feedback/i);
  });
});

it("reads again on each focus, and leaves nothing in memory or on the device", async () => {
  const transaction = vi.spyOn(IDBDatabase.prototype, "transaction");
  let latest = review({ isNew: true });
  const { queryClient, show } = open({ latest: null, newCount: 0 }, {
    "checkin.reviews": () => ({ reviews: [latest], earlier: null, latest, newCount: 1 }),
  });
  await screen.findByText(/Good week/);
  latest = review({ isNew: true, feedback: "Rest the knee." });
  act(() => void window.dispatchEvent(new Event("visibilitychange")));
  expect(await screen.findByText("Rest the knee.")).toBeVisible();
  expect(setItem).not.toHaveBeenCalled();
  expect(transaction).not.toHaveBeenCalled();
  show(null);
  await waitFor(() =>
    expect(queryClient.getQueryCache().findAll({ queryKey: [["checkin", "reviews"]] })).toEqual([])
  );
});

describe("the text of the card", () => {
  it("comes from the messages", async () => {
    const latest = review({ isNew: true });
    const reviews = [review({ weekStart: "2027-02-01", isNew: true, canChange: true }), latest];
    open({ latest, newCount: 2 }, {
      "checkin.reviews": () => ({ reviews, earlier: null, latest, newCount: 2 }),
    }, { wrapper: Marked });
    await screen.findByText("⟦New⟧");
    const data = [
      "Good week. Drink more water.",
      formatDate("en", new Date(review().reviewedAt)),
      formatPlainRange("en", "2027-01-25", "2027-01-31"),
    ];
    expect(untranslatedText(data)).toEqual([]);
  });

  it("is Portuguese in Portuguese", async () => {
    open({ latest: review({ isNew: true, feedback: null }), newCount: 2 }, {}, { wrapper: Portuguese });
    expect(await screen.findByText("Novo")).toBeVisible();
    expect(screen.getByRole("link", { name: "Ler feedback (2 novos)" })).toBeVisible();
    expect(screen.getByText("O teu treinador reviu esta semana e não deixou comentários.")).toBeVisible();
  });
});
