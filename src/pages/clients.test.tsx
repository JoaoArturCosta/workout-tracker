import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ProfileTab } from "@/components/coaching/profile-tab";
import { toast } from "@/components/ui/toast";
import { plainDateOf } from "@/lib/i18n/format";
import type { RouterOutputs } from "@/lib/trpc";
import { refuse, renderWithApi, type Handlers } from "@/test/api";
import { Marked, Portuguese, untranslatedText } from "@/test/locale";
import ClientsPage from "./clients";

const auth = vi.hoisted(() => ({ session: {} as Record<string, unknown> }));
vi.mock("@/lib/session-client", () => ({ signIn: vi.fn(), useSession: () => auth.session }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to, params }: {
    children: React.ReactNode;
    to: string;
    params?: { clientId: string };
  }) => <a href={to.replace("$clientId", params?.clientId ?? "")}>{children}</a>,
}));

type Row = RouterOutputs["coach"]["clients"]["list"][number];
const today = plainDateOf(new Date());
const day = (days: number) => new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
const terms = { startDate: today, checkinWeekday: 1 };
const nobody = {
  clientId: null,
  inviteExpiresAt: null,
  name: null,
  email: null,
  nextPaymentDate: null,
};
const active: Row = {
  ...nobody,
  ...terms,
  relationshipId: "r-active",
  status: "Active",
  clientId: "c-ines",
  label: "Ines from the gym",
  name: "Ines Fictícia",
  email: "ines@people.invalid",
};
const invited: Row = {
  ...nobody,
  ...terms,
  relationshipId: "r-invited",
  status: "Invited",
  label: "Sam",
  checkinWeekday: 3,
  inviteExpiresAt: day(14),
};
const ended: Row = {
  ...nobody,
  ...terms,
  relationshipId: "r-ended",
  status: "Ended",
  label: "Olga",
};
const link = { relationshipId: "r-new", token: "secret-token", inviteExpiresAt: day(14) };
const url = `${window.location.origin}/invite/secret-token`;

beforeEach(() => {
  toast.dismiss();
  auth.session = { status: "authenticated", data: { user: { id: "me" } } };
  Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
});

const open = (
  rows: Row[],
  handlers: Handlers = {},
  options?: Parameters<typeof renderWithApi>[2]
) =>
  renderWithApi(
    <ClientsPage />,
    {
      "coaching.status": () => ({ coach: { displayName: "Rui" }, relationship: null }),
      "coach.clients.list": () => rows,
      ...handlers,
    },
    options
  );
const group = (name: RegExp) => screen.findByRole("region", { name });
const press = (name: string, inside: HTMLElement = document.body) =>
  userEvent.click(within(inside).getByRole("button", { name }));
const answer = async (name: string) => press(name, await screen.findByRole("alertdialog"));

describe("who may see it", () => {
  it("refuses someone who is not a coach, and asks for no clients", async () => {
    const { request } = open([], {
      "coaching.status": () => ({ coach: null, relationship: null }),
    });
    expect(await screen.findByText("Only a coach can do this.")).toBeVisible();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/^Clients$/);
    expect(request).not.toHaveBeenCalledWith("coach.clients.list", undefined);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("asks a visitor to sign in", async () => {
    auth.session = { status: "unauthenticated", reason: "signed-out", data: null };
    open([]);
    expect(await screen.findByText("Sign in to see your clients.")).toBeVisible();
  });

  it("says so when it cannot tell", async () => {
    open([], {
      "coaching.status": () => {
        throw new Error("down");
      },
    });
    expect(await screen.findByText("Could not load your clients.")).toBeVisible();
  });

  it("says that it needs a connection", async () => {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    open([active]);
    expect(await screen.findByText(/^You are offline. Your clients/)).toBeVisible();
  });
});

describe("the list", () => {
  it("groups the clients, and links only to those who are Active", async () => {
    open([active, ended, invited]);
    const row = await group(/^Active/);
    expect(within(row).getByRole("link", { name: "Ines Fictícia" })).toHaveAttribute(
      "href",
      "/coach/clients/c-ines"
    );
    expect(row).toHaveTextContent("Ines from the gym");
    expect(row).toHaveTextContent("ines@people.invalid");
    expect(await group(/^Invited/)).toHaveTextContent(/Sam.*Wednesday.*Link works until/);
    expect(await group(/^Ended/)).toHaveTextContent("Olga");
    expect(screen.getAllByRole("link")).toHaveLength(1);
  });

  it("invites to a first client when there is nobody", async () => {
    open([]);
    expect(await screen.findByText("Invite your first client")).toBeVisible();
    expect(screen.queryByRole("region")).toBeNull();
  });

  it("says when a link has expired", async () => {
    open([{ ...invited, inviteExpiresAt: day(-1) }]);
    expect(await group(/^Invited/)).toHaveTextContent("Link expired on");
  });
});

describe("a new invite", () => {
  it("shows the link once, with its terms from today unless changed", async () => {
    const user = userEvent.setup();
    const { request } = open([], { "coach.invites.create": () => link });
    await screen.findByText("Invite your first client");
    await press("Invite client");
    const form = await screen.findByRole("dialog");
    await user.type(within(form).getByLabelText("Name"), " Sam ");
    await user.click(within(form).getByLabelText("Check-in day"));
    await user.click(await screen.findByRole("option", { name: "Wednesday" }));
    await press("Create link", form);

    expect(await screen.findByLabelText("Invite link")).toHaveValue(url);
    expect(request).toHaveBeenCalledWith("coach.invites.create", {
      label: "Sam",
      startDate: today,
      checkinWeekday: 3,
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText("Invite link for Sam")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Copy link" }));
    expect(await navigator.clipboard.readText()).toBe(url);
    await press("Done");
    expect(document.body).not.toHaveTextContent("Invite link for");
    expect(screen.queryByLabelText("Invite link")).toBeNull();
  });

  it("asks for what is missing, and sends nothing", async () => {
    const { request } = open([]);
    await screen.findByText("Invite your first client");
    await press("Invite client");
    const form = await screen.findByRole("dialog");
    await userEvent.clear(within(form).getByLabelText("Start date"));
    await press("Create link", form);
    expect(within(form).getByText("Enter a name of up to 80 characters.")).toBeVisible();
    expect(within(form).getByText("Choose a date within a year of today.")).toBeVisible();
    expect(within(form).getByText("Choose a day.")).toBeVisible();
    expect(request).not.toHaveBeenCalledWith("coach.invites.create", expect.anything());
  });

  it("keeps the form when it could not be sent", async () => {
    open([invited], {
      "coach.invites.update": () => refuse(409, "CHECKIN_DAY_FIXED"),
    });
    await press("Edit", await group(/^Invited/));
    const form = await screen.findByRole("dialog");
    expect(within(form).getByLabelText("Name")).toHaveValue("Sam");
    await press("Save", form);
    expect(await screen.findByText(/^The Check-in day of a former client/)).toBeVisible();
    expect(screen.getByRole("dialog")).toBeVisible();
  });
});

describe("what a coach does with a row", () => {
  it("makes a new link, and says that the earlier one stopped", async () => {
    const { request } = open([invited], { "coach.invites.renew": () => link });
    await press("New link", await group(/^Invited/));
    expect(await screen.findByLabelText("Invite link")).toHaveValue(url);
    expect(screen.getByText(/^The link you sent before no longer works/)).toBeVisible();
    expect(request).toHaveBeenCalledWith("coach.invites.renew", { relationshipId: "r-invited" });
  });

  it("cancels an invite only after a yes, and takes its link away", async () => {
    let rows = [invited];
    const { request } = open(rows, {
      "coach.clients.list": () => rows,
      "coach.invites.renew": () => ({ ...link, relationshipId: "r-invited" }),
      "coach.invites.cancel": () => {
        rows = [];
        return { ok: true };
      },
    });
    await press("New link", await group(/^Invited/));
    await screen.findByLabelText("Invite link");
    await press("Cancel invite");
    await answer("Cancel");
    expect(request).not.toHaveBeenCalledWith("coach.invites.cancel", expect.anything());
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await press("Cancel invite");
    await answer("Cancel invite");
    expect(await screen.findByText("Invite your first client")).toBeVisible();
    expect(screen.queryByLabelText("Invite link")).toBeNull();
  });

  it("ends the coaching of a client only after a yes", async () => {
    const { request } = open([active], { "coach.clients.end": () => ({ ok: true }) });
    await press("End coaching", await group(/^Active/));
    await answer("End coaching");
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith("coach.clients.end", { clientId: "c-ines" })
    );
  });

  it("invites a former client again without asking for a Check-in day", async () => {
    const { request } = open([ended], { "coach.invites.reinvite": () => link });
    await press("Invite again", await group(/^Ended/));
    const form = await screen.findByRole("dialog");
    expect(within(form).queryByLabelText("Check-in day")).toBeNull();
    expect(within(form).queryByLabelText("Name")).toBeNull();
    await press("Create link", form);
    expect(await screen.findByText("Invite link for Olga")).toBeVisible();
    expect(request).toHaveBeenCalledWith("coach.invites.reinvite", {
      relationshipId: "r-ended",
      startDate: today,
    });
  });

  it("reads the list again when a row had changed", async () => {
    let reads = 0;
    open([], {
      "coach.clients.list": () => (reads++ === 0 ? [invited] : [active]),
      "coach.invites.renew": () => refuse(409, "INVITE_STATE_CHANGED"),
    });
    await press("New link", await group(/^Invited/));
    expect(await screen.findByText(/^This invite changed in the meantime/)).toBeVisible();
    expect(await group(/^Active/)).toBeVisible();
  });
});

it("shows when the next payment is due, only where the coach wrote one", async () => {
  open([{ ...active, nextPaymentDate: "2027-03-01" }, invited, ended]);
  expect(await group(/^Active/)).toHaveTextContent("Next payment on Mar 1, 2027");
  expect(screen.getAllByText(/Next payment/)).toHaveLength(1);
});

it("shows a payment date that the coach just changed on the client's page", async () => {
  let nextPaymentDate = "2027-03-01";
  const handlers: Handlers = {
    "coach.clients.profile": () => ({
      intake: null,
      notes: { planLabel: null, nextPaymentDate, notes: null },
      targets: { weeks: { current: "2027-02-01", next: "2027-02-08" }, current: null, next: null },
    }),
    "coach.clients.updateNotes": (changes: { nextPaymentDate: string }) => {
      ({ nextPaymentDate } = changes);
      return { ok: true };
    },
    "coach.clients.list": () => [{ ...active, nextPaymentDate }],
  };
  const { show } = open([], handlers);
  await screen.findByText("Next payment on Mar 1, 2027");
  show(
    <>
      <ClientsPage />
      <ProfileTab clientId="c-ines" />
    </>
  );
  fireEvent.change(await screen.findByLabelText("Next payment date"), {
    target: { value: "2027-04-01" },
  });
  const notes = screen.getByRole("heading", { name: "Your notes" });
  await press("Save", notes.closest<HTMLElement>("[data-slot=card]")!);
  expect(await screen.findByText("Next payment on Apr 1, 2027")).toBeVisible();
});

describe("the text of the page", () => {
  const data = ["Ines Fictícia", "Ines from the gym", "ines@people.invalid", "Sam", "Olga"];

  it("comes from the messages, also in the form and beside a link", async () => {
    open([active, invited, ended], { "coach.invites.renew": () => link }, { wrapper: Marked });
    await press("⟦New link⟧", await group(/Invited/));
    await screen.findByLabelText("⟦Invite link⟧");
    await press("⟦Invite client⟧");
    await screen.findByRole("dialog");
    const dates = screen
      .getAllByRole("definition")
      .map(({ textContent }) => textContent ?? "");
    expect(untranslatedText([...data, ...dates])).toEqual([]);
  });

  it("names groups and days in Portuguese", async () => {
    open([{ ...active, nextPaymentDate: "2027-03-01" }, invited, ended], {}, { wrapper: Portuguese });
    expect(await group(/^Ativos/)).toHaveTextContent("segunda-feira");
    expect(await group(/^Ativos/)).toHaveTextContent("Próximo pagamento a 01/03/2027");
    expect(await group(/^Convidados/)).toHaveTextContent("quarta-feira");
    expect(await group(/^Terminados/)).toHaveTextContent("Olga");
  });
});
