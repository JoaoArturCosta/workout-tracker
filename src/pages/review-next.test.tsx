import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FeedbackDrafts } from "@/components/reviews/feedback-drafts";
import { toast } from "@/components/ui/toast";
import type { RouterOutputs } from "@/lib/trpc";
import { refuse, renderWithApi, type Handlers } from "@/test/api";
import { down, NO_DAY } from "@/test/checkins";
import { Marked, Portuguese, untranslatedText } from "@/test/locale";
import { reviewedClient, reviewHandlers } from "@/test/reviews";
import ReviewPage from "./review";

vi.mock("@/lib/session-client", () => ({
  signIn: vi.fn(),
  useSession: () => ({ status: "authenticated", data: { user: { id: "me" } } }),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to, params = {} }: {
    children: React.ReactNode;
    to: string;
    params?: Record<string, string>;
  }) => <a href={to.replace(/\$(\w+)/g, (_, name: string) => params[name])}>{children}</a>,
}));

type Row = RouterOutputs["coach"]["reviews"]["inbox"][number];
type Week = NonNullable<Row["week"]>;
type Status = Week["status"];

/** The last week that ended, on Wednesday 3 February. */
const WEEK = "2027-01-25";
const EARLIER = "2027-01-18";
const NAMES = { "c-ana": "Ana Fictícia", "c-ines": "Ines Fictícia", "c-rui": "Rui Inventado" };
type ClientId = keyof typeof NAMES;

const week = (weekStart: string, status: Status = "ready"): Week => ({
  weekStart,
  status,
  checkin: true,
  daysLogged: 6,
  draft: false,
  reopened: false,
});
/** `weeks` are those that need a look, the newest first, or the one that needs none. */
const row = (clientId: ClientId, ...weeks: Week[]): Row => ({
  clientId,
  name: NAMES[clientId],
  firstWeekEnds: weeks.length ? null : "2027-02-07",
  week: weeks[0] ?? null,
  older: weeks.slice(1),
  newer: null,
});
const done = (clientId: ClientId) => row(clientId, week(WEEK, "reviewed"));

const clients = () =>
  Object.fromEntries(
    Object.entries(NAMES).map(([clientId, name]) => {
      const client = reviewedClient({ name });
      client.days.set("2027-01-26", { ...NO_DAY, weightKg: 80, steps: 8000 });
      return [clientId, client];
    })
  );

const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
beforeEach(() => {
  toast.dismiss();
  vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date("2027-02-03T09:00:00") });
});
afterEach(() => vi.useRealTimers());

const page = (clientId: string, weekStart: string) => (
  <FeedbackDrafts><ReviewPage clientId={clientId} weekStart={weekStart} /></FeedbackDrafts>
);
/** The review of Ines, with what the inbox says from the mark on. */
const open = (
  inbox: Row[],
  { handlers = {}, all = clients(), ...options }: {
    handlers?: Handlers;
    all?: ReturnType<typeof clients>;
  } & Parameters<typeof renderWithApi>[2] = {}
) => {
  const view = renderWithApi(
    page("c-ines", WEEK),
    { ...reviewHandlers(all), "coach.reviews.inbox": () => inbox, ...handlers },
    options
  );
  const calls = (name: string) =>
    view.request.mock.calls.filter(([path]) => path === `coach.reviews.${name}`);
  return {
    ...view,
    all,
    asked: () => calls("inbox").length,
    sent: (name: string) => calls(name).map(([, input]) => input),
    /** Goes where a link leads, as the router does: the drafts above the page stay. */
    follow: (link: HTMLElement) => {
      const [, clientId, weekStart] = /^\/coach\/clients\/([^/]+)\/weeks\/([^/]+)$/.exec(
        link.getAttribute("href")!
      )!;
      view.show(page(clientId, weekStart));
    },
  };
};
const box = () => screen.findByRole("textbox", { name: "Feedback" });
const mark = async () =>
  user.click(await screen.findByRole("button", { name: "Mark as reviewed" }));
const marked = () => screen.findByText("You marked this week on Feb 3, 2027.");
const NEXT = /^Next:/;
const next = () => screen.findByRole("link", { name: NEXT });
const noNext = () => expect(screen.queryByRole("link", { name: NEXT })).toBeNull();
const NOTHING = "No week is waiting for you.";
const toInbox = () => screen.findByRole("link", { name: "Weeks to review" });
const noWayOn = () => {
  noNext();
  expect(screen.queryByText(NOTHING)).toBeNull();
  expect(screen.queryByRole("link", { name: "Weeks to review" })).toBeNull();
};

describe("the next week to review", () => {
  it("is offered after a mark, with the client and the week, from an inbox read after it", async () => {
    let rows = [row("c-ines", week(WEEK)), row("c-rui", week(EARLIER))];
    const view = open([], { handlers: { "coach.reviews.inbox": () => rows } });
    await box();
    noWayOn();
    expect(view.asked()).toBe(0);
    rows = [done("c-ines"), row("c-rui", week(WEEK))];
    await mark();
    expect(await next()).toHaveTextContent("Next: Rui Inventado Jan 25 – 31, 2027");
    expect(await next()).toHaveAttribute("href", `/coach/clients/c-rui/weeks/${WEEK}`);
    expect(view.asked()).toBe(1);
  });

  it.each<[string, Row[], ClientId, string]>([
    ["an older week of the same client", [row("c-ana", week(WEEK)), row("c-ines", week(EARLIER)), row("c-rui", week(WEEK))], "c-ines", EARLIER],
    ["the client below in the inbox", [row("c-ana", week(WEEK)), done("c-ines"), row("c-rui", week(WEEK))], "c-rui", WEEK],
    ["the first client after the last one", [row("c-ana", week(WEEK)), done("c-ines"), done("c-rui")], "c-ana", WEEK],
    ["a week that changed", [done("c-ines"), row("c-rui", week(EARLIER, "changed"))], "c-rui", EARLIER],
    ["a week with a text that is not published", [done("c-ines"), row("c-rui", week(EARLIER, "unpublished"))], "c-rui", EARLIER],
    ["the older week, when this one changed again", [row("c-ines", week(WEEK, "changed"), week(EARLIER))], "c-ines", EARLIER],
    ["the first client, when this one has just left", [row("c-ana", week(WEEK)), row("c-rui", week(WEEK))], "c-ana", WEEK],
  ])("is %s", async (_, rows, clientId, weekStart) => {
    open(rows);
    await mark();
    const link = await next();
    expect(link).toHaveAttribute("href", `/coach/clients/${clientId}/weeks/${weekStart}`);
    expect(link).toHaveTextContent(NAMES[clientId]);
    expect(screen.queryByText(NOTHING)).toBeNull();
  });

  it.each<[string, Row[]]>([
    ["every week is reviewed", [done("c-ines"), done("c-rui")]],
    ["the others wait for their clients", [done("c-ines"), row("c-rui", week(WEEK, "waiting"))]],
    ["the others are in their first week", [done("c-ines"), row("c-rui")]],
    ["nobody is a client any more", []],
  ])("is the way back to the inbox when %s", async (_, rows) => {
    open(rows);
    await mark();
    expect(await screen.findByText(NOTHING)).toBeVisible();
    expect(await toInbox()).toHaveAttribute("href", "/coach");
    noNext();
  });

  it("does not say that nothing waits when only this week needs a look again", async () => {
    open([row("c-ines", week(WEEK, "changed"))]);
    await mark();
    expect(await toInbox()).toHaveAttribute("href", "/coach");
    noNext();
    expect(screen.queryByText(NOTHING)).toBeNull();
  });

  it("is not offered when the mark was refused", async () => {
    const view = open([row("c-rui", week(WEEK))], {
      handlers: { "coach.reviews.mark": () => refuse(409, "WEEK_CHANGED") },
    });
    await mark();
    await screen.findByRole("button", { name: "Mark as reviewed" });
    await act(() => vi.advanceTimersByTimeAsync(50));
    noWayOn();
    expect(view.asked()).toBe(0);
  });

  it("is not offered on a week that was marked in an earlier visit", async () => {
    const view = open([done("c-ines"), row("c-rui", week(WEEK))]);
    await mark();
    await next();
    view.show(null);
    view.show(page("c-ines", WEEK));
    await marked();
    await act(() => vi.advanceTimersByTimeAsync(50));
    noWayOn();
    expect(view.asked()).toBe(1);
  });

  it("leaves no client in memory after the page is left", async () => {
    const view = open([done("c-ines"), row("c-rui", week(WEEK))]);
    const cached = () =>
      view.queryClient.getQueryCache().findAll({ queryKey: [["coach", "reviews", "inbox"]] });
    await mark();
    await next();
    expect(cached()).toHaveLength(1);
    view.show(null);
    await waitFor(() => expect(cached()).toEqual([]));
  });

  it("names nobody any more once the server refuses", async () => {
    let refused = false;
    const view = open([], {
      handlers: {
        "coach.reviews.inbox": () =>
          refused ? refuse(403, "NOT_A_COACH") : [row("c-rui", week(WEEK))],
      },
    });
    await mark();
    await next();
    refused = true;
    act(() => void window.dispatchEvent(new Event("visibilitychange")));
    await waitFor(() => expect(screen.queryByText(/Rui Inventado/)).toBeNull());
    noWayOn();
    expect(view.asked()).toBe(2);
  });

  it("goes away while there is a text to publish, and is asked again after it", async () => {
    let rows = [done("c-ines"), row("c-rui", week(WEEK))];
    const view = open([], { handlers: { "coach.reviews.inbox": () => rows } });
    await mark();
    await next();
    await user.type(await box(), "Mais isto");
    noWayOn();
    rows = [row("c-ana", week(WEEK)), done("c-ines"), done("c-rui")];
    await mark();
    expect(await next()).toHaveTextContent("Ana Fictícia");
    expect(view.asked()).toBe(2);
  });

  it("says when it could not be read, and can try again", async () => {
    let fails = true;
    open([], {
      handlers: {
        "coach.reviews.inbox": () => (fails ? down() : [row("c-rui", week(WEEK))]),
      },
    });
    await mark();
    expect(await screen.findByText("Could not load the weeks to review.")).toBeVisible();
    noWayOn();
    fails = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await next()).toHaveTextContent("Rui Inventado");
  });

  it("does not carry the text of one client to the next", async () => {
    const view = open([done("c-ines"), row("c-rui", week(WEEK))]);
    await user.type(await box(), "Só para a Ines");
    await mark();
    view.follow(await next());
    await screen.findByRole("link", { name: "Rui Inventado" });
    expect(await box()).toHaveValue("");
    // The link belongs to the mark of the page before.
    noNext();
    await act(() => vi.advanceTimersByTimeAsync(2100));
    expect(view.sent("saveDraft")).not.toContainEqual(expect.objectContaining({ clientId: "c-rui" }));
    await user.type(await box(), "Só para o Rui");
    // Before that is saved, the week they came from still has its own text.
    view.show(page("c-ines", WEEK));
    await screen.findByRole("link", { name: "Ines Fictícia" });
    expect(await box()).toHaveValue("Só para a Ines");
    view.show(page("c-rui", WEEK));
    await screen.findByRole("link", { name: "Rui Inventado" });
    expect(await box()).toHaveValue("Só para o Rui");
    await mark();
    await marked();
    expect(view.sent("mark")).toEqual([
      expect.objectContaining({ clientId: "c-ines", weekStart: WEEK, text: "Só para a Ines" }),
      expect.objectContaining({ clientId: "c-rui", weekStart: WEEK, was: "", text: "Só para o Rui" }),
    ]);
    expect(view.all["c-ines"].reviewWeek(WEEK).review.published).toBe("Só para a Ines");
    expect(view.all["c-rui"].reviewWeek(WEEK).review.published).toBe("Só para o Rui");
  });

  it("does not carry it to an older week of the same client", async () => {
    const view = open([row("c-ines", week(EARLIER))]);
    await user.type(await box(), "Desta semana");
    await mark();
    view.follow(await next());
    await screen.findByRole("heading", { name: /Jan 18/ });
    expect(await box()).toHaveValue("");
    await act(() => vi.advanceTimersByTimeAsync(2100));
    expect(view.sent("saveDraft")).not.toContainEqual(expect.objectContaining({ weekStart: EARLIER }));
    expect(view.all["c-ines"].reviewWeek(EARLIER).review.text).toBe("");
    await user.type(await box(), "Da semana antes");
    view.show(page("c-ines", WEEK));
    await screen.findByRole("heading", { name: /Jan 25/ });
    expect(await box()).toHaveValue("Desta semana");
  });

  it("is in Portuguese, and comes from the messages", async () => {
    const rows = [done("c-ines"), row("c-rui", week(WEEK))];
    const view = open(rows, { wrapper: Portuguese });
    await user.click(await screen.findByRole("button", { name: "Marcar como revista" }));
    const link = await screen.findByRole("link", { name: /^A seguir: Rui Inventado/ });
    expect(link).toHaveTextContent("25/01/2027 – 31/01/2027");
    view.unmount();
    open(rows, { wrapper: Marked });
    await screen.findByRole("textbox");
    const button = screen.getAllByRole("button").find((one) => /Mark as reviewed/.test(one.textContent!))!;
    await user.click(button);
    await screen.findByText(/Rui Inventado/);
    expect(
      untranslatedText([
        "Ines Fictícia", "Rui Inventado",
        ...["Mon", "Tues", "Wednes", "Thurs", "Fri", "Satur", "Sun"].map((day) => `${day}day, January`),
        ...["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun", "Jan"],
      ])
    ).toEqual([]);
  });

  it("leads back in Portuguese", async () => {
    open([done("c-ines")], { wrapper: Portuguese });
    await user.click(await screen.findByRole("button", { name: "Marcar como revista" }));
    expect(await screen.findByRole("link", { name: "Semanas por rever" })).toHaveAttribute("href", "/coach");
    expect(screen.getByText("Não tens nenhuma semana por rever.")).toBeVisible();
  });
});
