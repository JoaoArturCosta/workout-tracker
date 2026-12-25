import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { EndClient } from "@/components/coaching/end-client";
import { ProfileTab } from "@/components/coaching/profile-tab";
import { toast } from "@/components/ui/toast";
import { formatPlainRange } from "@/lib/i18n/format";
import type { RouterOutputs } from "@/lib/trpc";
import { refuse, renderWithApi, type Handlers } from "@/test/api";
import { Marked, Portuguese, untranslatedText } from "@/test/locale";
import InboxPage from "./inbox";

const auth = vi.hoisted(() => ({ session: {} as Record<string, unknown> }));
vi.mock("@/lib/session-client", () => ({ signIn: vi.fn(), useSession: () => auth.session }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to, params = {}, ...rest }: {
    children: React.ReactNode;
    to: string;
    params?: Record<string, string>;
    className?: string;
  }) => (
    <a {...rest} href={to.replace(/\$(\w+)/g, (_, name: string) => params[name])}>
      {children}
    </a>
  ),
}));

type Row = RouterOutputs["coach"]["reviews"]["inbox"][number];
type Week = NonNullable<Row["week"]>;

const LAST = "2027-01-25";
const week = (values: Partial<Week> = {}): Week => ({
  weekStart: LAST,
  status: "ready",
  checkin: true,
  daysLogged: 6,
  draft: false,
  reopened: false,
  ...values,
});
const row = (name: string, values: Partial<Row> = {}): Row => ({
  clientId: `c-${name.toLowerCase()}`,
  name,
  firstWeekEnds: null,
  week: week(),
  older: [],
  newer: null,
  ...values,
});
const isCoach = () => ({ coach: { displayName: "Rui" }, relationship: null });

const open = (
  rows: Row[],
  handlers: Handlers = {},
  options?: Parameters<typeof renderWithApi>[2]
) =>
  renderWithApi(
    <InboxPage />,
    {
      "coaching.status": isCoach,
      "coach.reviews.inbox": () => rows,
      "coach.clients.list": () => [],
      ...handlers,
    },
    options
  );
const group = (name: RegExp) => screen.findByRole("region", { name });
const rowOf = (name: string) =>
  screen.getByRole("link", { name: new RegExp(`^${name}`) }).closest("li")!;

beforeEach(() => {
  toast.dismiss();
  auth.session = { status: "authenticated", data: { user: { id: "me" } } };
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
});

describe("who may see it", () => {
  it("refuses someone who is not a coach, and asks for no weeks", async () => {
    const { request } = open([], {
      "coaching.status": () => ({ coach: null, relationship: null }),
    });
    expect(await screen.findByText("Only a coach can do this.")).toBeVisible();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/^Weeks to review$/);
    expect(request).not.toHaveBeenCalledWith("coach.reviews.inbox", undefined);
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("asks a visitor to sign in", () => {
    auth.session = { status: "unauthenticated", reason: "signed-out", data: null };
    const { request } = open([]);
    expect(screen.getByText("Sign in to see your clients.")).toBeVisible();
    expect(request).not.toHaveBeenCalled();
  });

  it("shows nothing any more once the server refuses", async () => {
    let refused = false;
    const { queryClient } = open([], {
      "coach.reviews.inbox": () => (refused ? refuse(403, "NOT_A_COACH") : [row("Ana")]),
    });
    await group(/^Ready/);
    refused = true;
    await act(() => queryClient.invalidateQueries());
    expect(await screen.findByText("Only a coach can do this.")).toBeVisible();
    expect(screen.queryByText("Ana")).toBeNull();
  });
});

describe("the groups", () => {
  it("puts each client where their most urgent week belongs", async () => {
    open([
      row("Ana"),
      row("Bruno", { week: week({ status: "changed" }) }),
      row("Carla", { week: week({ status: "unpublished" }) }),
      row("Duarte", { week: week({ status: "waiting", checkin: false }) }),
      row("Eva", { week: week({ status: "reviewed" }) }),
      row("Filipe", { week: null, firstWeekEnds: "2027-02-07" }),
    ]);
    const names = (region: HTMLElement) =>
      within(region)
        .getAllByRole("link")
        .map((link) => link.textContent!.match(/^(Ana|Bruno|Carla|Duarte|Eva|Filipe)/)?.[0]);
    const ready = await group(/^Ready for review 3$/);
    // The list of all clients is "Clients", so the two pages can be told apart.
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/^Weeks to review$/);
    expect(names(ready)).toEqual(["Ana", "Bruno", "Carla"]);
    expect(names(await group(/^Waiting for the client 1$/))).toEqual(["Duarte"]);
    expect(names(await group(/^Up to date 2$/))).toEqual(["Eva", "Filipe"]);
  });

  it("links each row to that client's week, and a first week to the client", async () => {
    open([
      row("Ana"),
      row("Bruno", { week: week({ weekStart: "2027-01-11", status: "changed" }) }),
      row("Eva", { week: week({ status: "reviewed" }) }),
      row("Filipe", { week: null, firstWeekEnds: "2027-02-07" }),
    ]);
    await group(/^Ready/);
    const target = (name: string) =>
      within(rowOf(name)).getByRole("link").getAttribute("href");
    expect(target("Ana")).toBe("/coach/clients/c-ana/weeks/2027-01-25");
    expect(target("Bruno")).toBe("/coach/clients/c-bruno/weeks/2027-01-11");
    expect(target("Eva")).toBe("/coach/clients/c-eva/weeks/2027-01-25");
    expect(target("Filipe")).toBe("/coach/clients/c-filipe");
    expect(rowOf("Filipe")).toHaveTextContent("First week");
    expect(rowOf("Filipe")).toHaveTextContent("Ends on Feb 7, 2027");
  });
});

describe("what a row says", () => {
  it.each<[string, Partial<Week>, string[], RegExp | null]>([
    ["a week with its check-in", {}, ["Jan 25 – 31, 2027", "6 of 7 days logged"], /not sent|Draft/],
    ["no check-in", { checkin: false, daysLogged: 0 }, ["Weekly check-in not sent · 0 of 7 days logged"], null],
    ["too old to count", { checkin: false, daysLogged: null }, ["Weekly check-in not sent"], /of 7/],
    ["a draft", { draft: true }, ["Draft"], null],
    ["changed", { status: "changed" }, ["Changed since you reviewed it"], /not published/],
    ["newer text", { status: "unpublished", draft: true }, ["Newer text not published", "Draft"], /Changed/],
    ["opened again, no answer", { status: "waiting", reopened: true }, ["You opened this week again. No change yet."], null],
    ["opened again, answered", { reopened: true }, ["You opened this week again."], /No change yet/],
    ["reviewed", { status: "reviewed" }, ["Reviewed"], /Draft|Changed/],
  ])("%s", async (_, values, says, never) => {
    open([row("Ana", { week: week(values) })]);
    await screen.findByRole("link", { name: /^Ana/ });
    for (const text of says) expect(rowOf("Ana")).toHaveTextContent(text);
    if (never) expect(rowOf("Ana")).not.toHaveTextContent(never);
  });

  it("opens the older weeks, each with its own state and link", async () => {
    open([
      row("Ana", {
        older: [
          week({ weekStart: "2027-01-18", status: "changed" }),
          week({ weekStart: "2027-01-11", checkin: false, daysLogged: 2, draft: true }),
        ],
      }),
      row("Bruno", { older: [week({ weekStart: "2027-01-18" })] }),
    ]);
    await group(/^Ready for review 2$/);
    expect(within(rowOf("Bruno")).getByText("and 1 older week")).toBeVisible();
    const older = within(rowOf("Ana")).getAllByRole("link", { hidden: true }).slice(1);
    for (const link of older) expect(link).not.toBeVisible();
    await userEvent.click(within(rowOf("Ana")).getByText("and 2 older weeks"));
    for (const link of older) expect(link).toBeVisible();
    expect(older.map((link) => link.getAttribute("href"))).toEqual([
      "/coach/clients/c-ana/weeks/2027-01-18",
      "/coach/clients/c-ana/weeks/2027-01-11",
    ]);
    expect(older[0]).toHaveTextContent("Changed since you reviewed it");
    expect(older[1]).toHaveTextContent("Weekly check-in not sent · 2 of 7 days logged");
    expect(older[1]).toHaveTextContent("Draft");
  });

  it("names a last week that waits while an older one is shown", async () => {
    open([
      row("Ana", {
        week: week({ weekStart: "2027-01-18" }),
        newer: week({ status: "waiting", checkin: false }),
      }),
    ]);
    const waiting = await screen.findByRole("link", { name: /^Waiting for the client/ });
    expect(waiting).toHaveTextContent("Jan 25 – 31, 2027");
    expect(waiting).toHaveAttribute("href", "/coach/clients/c-ana/weeks/2027-01-25");
    expect(await group(/^Ready for review 1$/)).toContainElement(waiting);
    expect(screen.queryByRole("region", { name: /^Waiting/ })).toBeNull();
  });
});

describe("when there is little to show", () => {
  const invite = (days: number) => ({
    relationshipId: `r${days}`,
    status: "Invited",
    label: "Sam",
    inviteExpiresAt: new Date(Date.now() + days * 86_400_000).toISOString(),
  });
  const wayToInvite = () => screen.getByRole("link", { name: "Invite client" });

  it("shows a new coach how to invite a client", async () => {
    open([]);
    expect(await screen.findByRole("heading", { name: "Invite your first client" })).toBeVisible();
    expect(wayToInvite()).toHaveAttribute("href", "/coach/clients");
    expect(screen.queryByText(/open/)).toBeNull();
    expect(screen.queryByRole("region")).toBeNull();
  });

  it("says that invites are open, and counts no expired one", async () => {
    open([], { "coach.clients.list": () => [invite(1), invite(13), invite(-1)] });
    expect(await screen.findByText(/^2 invites are open/)).toBeVisible();
    expect(wayToInvite()).toBeVisible();
  });

  it("shows the way to invite also when the invites cannot be read", async () => {
    open([], {
      "coach.clients.list": () => {
        throw new Error("down");
      },
    });
    expect(await screen.findByRole("heading", { name: "Invite your first client" })).toBeVisible();
    expect(wayToInvite()).toBeVisible();
  });

  it("says that no week waits for the coach, above the other groups", async () => {
    const { request } = open([row("Eva", { week: week({ status: "reviewed" }) })]);
    expect(await screen.findByText("No week is waiting for you.")).toBeVisible();
    expect(await group(/^Up to date 1$/)).toBeVisible();
    expect(screen.queryByText("Invite your first client")).toBeNull();
    expect(request).not.toHaveBeenCalledWith("coach.clients.list", undefined);
  });

  it("says why there is no list, and never that nothing waits", async () => {
    open([], {
      "coach.reviews.inbox": () => {
        throw new Error("down");
      },
    });
    expect(await screen.findByText("Could not load the weeks to review.")).toBeVisible();
    expect(screen.queryByText("No week is waiting for you.")).toBeNull();
    expect(screen.queryByText("Invite your first client")).toBeNull();
    expect(screen.getByRole("link", { name: "All clients and invites" })).toHaveAttribute(
      "href",
      "/coach/clients"
    );
  });

  it("says that the list can be old without a connection", async () => {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    open([row("Ana")]);
    expect(await screen.findByText(/^You are offline. The weeks to review/)).toBeVisible();
  });
});

describe("how long it is right", () => {
  const cached = ({ queryClient }: ReturnType<typeof open>) =>
    queryClient.getQueryCache().findAll({ queryKey: [["coach", "reviews", "inbox"]] });

  it("reads again on each focus, and keeps nothing after the page is left", async () => {
    let rows = [row("Ana")];
    const view = open([], { "coach.reviews.inbox": () => rows });
    await group(/^Ready for review 1$/);
    rows = [row("Ana", { week: week({ status: "reviewed" }) })];
    act(() => void window.dispatchEvent(new Event("visibilitychange")));
    expect(await group(/^Up to date 1$/)).toBeVisible();
    expect(cached(view)).toHaveLength(1);
    view.show(null);
    await waitFor(() => expect(cached(view)).toHaveLength(0));
  });

  it.each([
    ["it worked", () => ({ ok: true })],
    ["the client ended it first", () => refuse(404, "CLIENT_NOT_FOUND")],
  ])("loses a client whose coaching ended: %s", async (_, end) => {
    let rows = [row("Ana"), row("Bruno")];
    const { show } = open([], {
      "coach.reviews.inbox": () => rows,
      "coach.clients.end": () => {
        rows = rows.slice(1);
        return end();
      },
    });
    await group(/^Ready for review 2$/);
    show(<><InboxPage /><EndClient clientId="c-ana" name="Ana" /></>);
    await userEvent.click(screen.getByRole("button", { name: "End coaching" }));
    const question = await screen.findByRole("alertdialog");
    await userEvent.click(within(question).getByRole("button", { name: "End coaching" }));
    expect(await group(/^Ready for review 1$/)).toHaveTextContent("Bruno");
    expect(screen.queryByText("Ana")).toBeNull();
  });

  it("shows a week as changed once the coach changed its targets", async () => {
    let status: Week["status"] = "reviewed";
    const { show } = open([], {
      "coach.reviews.inbox": () => [row("Ana", { week: week({ status }) })],
      "coach.clients.profile": () => ({
        intake: null,
        notes: { planLabel: null, nextPaymentDate: null, notes: null },
        targets: { weeks: { current: "2027-02-01", next: "2027-02-08" }, current: null, next: null },
      }),
      "coach.clients.setTargets": () => {
        status = "changed";
        return { ok: true };
      },
    });
    await group(/^Up to date 1$/);
    show(<><InboxPage /><ProfileTab clientId="c-ana" /></>);
    fireEvent.change(await screen.findByLabelText(/^Steps/), { target: { value: "9000" } });
    const targets = screen.getByRole("heading", { name: "Daily targets" });
    await userEvent.click(
      within(targets.closest<HTMLElement>("[data-slot=card]")!).getByRole("button", { name: /^Save/ })
    );
    expect(await group(/^Ready for review 1$/)).toHaveTextContent("Changed since");
  });
});

describe("the text of the page", () => {
  const everything = [
    row("Ana", { older: [week({ weekStart: "2027-01-18", draft: true })] }),
    row("Bruno", { week: week({ status: "changed" }), newer: week({ status: "waiting" }) }),
    row("Carla", { week: week({ status: "unpublished" }) }),
    row("Duarte", { week: week({ status: "waiting", reopened: true, checkin: false }) }),
    row("Eva", { week: week({ status: "reviewed" }) }),
    row("Filipe", { week: null, firstWeekEnds: "2027-02-07" }),
  ];
  const names = everything.map(({ name }) => name);

  it("comes from the messages", async () => {
    open(everything, {}, { wrapper: Marked });
    await group(/Ready/);
    const dates = [
      formatPlainRange("en", "2027-01-25", "2027-01-31"),
      formatPlainRange("en", "2027-01-18", "2027-01-24"),
    ];
    expect(untranslatedText([...names, ...dates])).toEqual([]);
  });

  it("comes from the messages when nobody is coached", async () => {
    const inviteExpiresAt = new Date(Date.now() + 86_400_000).toISOString();
    const invite = { status: "Invited", inviteExpiresAt };
    open([], { "coach.clients.list": () => [invite] }, { wrapper: Marked });
    await screen.findByText(/invite is open/);
    expect(untranslatedText()).toEqual([]);
  });
  it("is Portuguese in Portuguese", async () => {
    open(everything, {}, { wrapper: Portuguese });
    expect(await group(/^Por rever 3$/)).toHaveTextContent("e mais 1 semana antiga");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/^Semanas por rever$/);
    expect(rowOf("Bruno")).toHaveTextContent("Mudou desde que a marcaste como revista");
    expect(rowOf("Duarte")).toHaveTextContent("Check-in semanal por enviar · 6 de 7 dias registados");
    expect(rowOf("Filipe")).toHaveTextContent("Acaba a 07/02/2027");
  });
});
