import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ClientTabs } from "@/components/coaching/client-tabs";
import { ProfileTab } from "@/components/coaching/profile-tab";
import { toast } from "@/components/ui/toast";
import { refuse, renderWithApi, type Handlers } from "@/test/api";
import { reviewedClient } from "@/test/reviews";
import { English, Marked, Portuguese, render, untranslatedText } from "@/test/locale";
import ClientPage from "./client";

const auth = vi.hoisted(() => ({ session: {} as object }));
const navigate = vi.hoisted(() => vi.fn());
vi.mock("@/lib/session-client", () => ({
  signIn: vi.fn(async () => true),
  useSession: () => auth.session,
}));
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => navigate,
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => (
    <a href={to}>{children}</a>
  ),
}));

const ines = {
  name: "Ines Fictícia",
  email: "ines@people.invalid",
  startDate: "2027-02-01",
  checkinWeekday: 1,
};

beforeEach(() => {
  vi.clearAllMocks();
  toast.dismiss();
  auth.session = { status: "authenticated", data: { user: { id: "me" } } };
});

const profile = {
  intake: null,
  notes: null,
  targets: { weeks: { current: "2027-02-01", next: "2027-02-08" }, current: null, next: null },
};

const open = (handlers: Handlers, options?: Parameters<typeof renderWithApi>[2]) =>
  renderWithApi(
    <ClientPage clientId="c-ines" />,
    { "coach.programme.list": () => [], "coach.clients.profile": () => profile, ...handlers },
    options
  );

describe("the page of a client", () => {
  it("shows who they are and the terms", async () => {
    const { request } = open({ "coach.clients.get": () => ines });
    expect(await screen.findByRole("heading", { name: "Ines Fictícia" })).toBeVisible();
    expect(screen.getByText("ines@people.invalid")).toBeVisible();
    expect(screen.getByText("Feb 1, 2027")).toBeVisible();
    expect(screen.getByText("Monday")).toBeVisible();
    expect(request).toHaveBeenCalledWith("coach.clients.get", { clientId: "c-ines" });
    const tabs = screen.getAllByRole("tab").map(({ textContent }) => textContent);
    expect(tabs).toEqual(["Programme", "Training", "Profile", "Check-ins"]);
    expect(await screen.findByText(/^This client has no templates yet/)).toBeVisible();
    // The other tabs ask when they are opened.
    for (const path of ["coach.training.log", "coach.clients.profile", "coach.reviews.week"]) {
      expect(request).not.toHaveBeenCalledWith(path, expect.anything());
    }
    await userEvent.click(screen.getByRole("tab", { name: "Profile" }));
    expect(await screen.findByText("Your client has not filled this in yet.")).toBeVisible();
    expect(request).toHaveBeenCalledWith("coach.clients.profile", { clientId: "c-ines" });
  });

  it("ends the coaching after a yes, and returns to the list", async () => {
    const user = userEvent.setup();
    const { request } = open({
      "coach.clients.get": () => ines,
      "coach.clients.end": () => ({ ok: true }),
    });
    await user.click(await screen.findByRole("button", { name: "End coaching" }));
    const question = await screen.findByRole("alertdialog");
    expect(question).toHaveTextContent("End coaching Ines Fictícia?");
    expect(request).not.toHaveBeenCalledWith("coach.clients.end", expect.anything());
    await user.click(within(question).getByRole("button", { name: "End coaching" }));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith({ to: "/coach/clients", replace: true }));
    expect(request).toHaveBeenCalledWith("coach.clients.end", { clientId: "c-ines" });
  });

  it("stays when the end was refused, and says why", async () => {
    let ended = false;
    const user = userEvent.setup();
    open({
      "coach.clients.get": () => (ended ? refuse(404, "CLIENT_NOT_FOUND") : ines),
      "coach.clients.end": () => {
        ended = true;
        return refuse(404, "CLIENT_NOT_FOUND");
      },
    });
    await user.click(await screen.findByRole("button", { name: "End coaching" }));
    const question = await screen.findByRole("alertdialog");
    await user.click(within(question).getByRole("button", { name: "End coaching" }));
    // The client ended it first. Nothing of theirs stays on the screen.
    await waitFor(() => expect(screen.queryByText("ines@people.invalid")).toBeNull());
    expect(navigate).not.toHaveBeenCalled();
    expect(screen.getByRole("link", { name: "All clients" })).toHaveAttribute("href", "/coach/clients");
  });
});

it("shows nothing of the client once a tab learns that the coaching has ended", async () => {
  let ended = false;
  const answer = (value: unknown) => () => (ended ? refuse(404, "CLIENT_NOT_FOUND") : value);
  const { queryClient } = open({
    "coach.clients.get": answer(ines),
    "coach.programme.list": answer([]),
  });
  await screen.findByText(/^This client has no templates yet/);
  ended = true;
  await queryClient.refetchQueries({ queryKey: [["coach", "programme"]] });
  await waitFor(() => expect(screen.queryByText("ines@people.invalid")).toBeNull());
  expect(screen.getByText(/^This person is not your client/)).toBeVisible();
  expect(screen.queryByRole("tab")).toBeNull();
});

it("shows nothing of the client once the check-ins say that the coaching has ended", async () => {
  let ended = false;
  const answer = (value: unknown) => () => (ended ? refuse(404, "CLIENT_NOT_FOUND") : value);
  open({
    "coach.clients.get": answer(ines),
    "coach.reviews.week": answer(reviewedClient().reviewWeek(null)),
  });
  const tab = await screen.findByRole("tab", { name: "Check-ins" });
  ended = true;
  await userEvent.click(tab);
  await waitFor(() => expect(screen.queryByText("ines@people.invalid")).toBeNull());
  expect(screen.getByText(/^This person is not your client/)).toBeVisible();
  expect(screen.queryByRole("tab")).toBeNull();
});

it("keeps what the coach typed about a client while they look at another tab", async () => {
  const user = userEvent.setup();
  open({
    "coach.clients.get": () => ines,
    "coach.training.log": () => ({ weeks: [], hasEarlier: false, workouts: [] }),
    "coach.reviews.week": () => reviewedClient().reviewWeek(null),
  });
  await user.click(await screen.findByRole("tab", { name: "Profile" }));
  await user.type(await screen.findByLabelText("Private notes"), "Prefere manhãs");
  await user.type(screen.getByLabelText("Steps per day"), "8000");
  for (const name of ["Training", "Programme", "Check-ins"]) {
    await user.click(screen.getByRole("tab", { name }));
    expect(screen.getByRole("tab", { name })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("textbox")).toBeNull();
  }
  await user.click(screen.getByRole("tab", { name: "Profile" }));
  expect(screen.getByLabelText("Private notes")).toBeVisible();
  expect(screen.getByLabelText("Private notes")).toHaveValue("Prefere manhãs");
  expect(screen.getByLabelText("Steps per day")).toHaveValue("8000");
});

describe("an address that says what to open", () => {
  const openAt = (start: { tab?: string; targetsWeek?: string }) =>
    renderWithApi(<ClientPage clientId="c-ines" {...start} />, {
      "coach.clients.get": () => ines,
      "coach.programme.list": () => [],
      "coach.clients.profile": () => profile,
    });
  const isOpen = async (name: string) =>
    expect(await screen.findByRole("tab", { name })).toHaveAttribute("aria-selected", "true");

  it("opens the targets of the week it names", async () => {
    openAt({ tab: "profile", targetsWeek: "2027-02-08" });
    await isOpen("Profile");
    const next = await screen.findByRole("button", { name: "Next week, from Feb 8, 2027" });
    expect(next).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("group", { name: "Week" })).toHaveFocus();
  });

  it("opens those of this week when it names one that has passed", async () => {
    openAt({ tab: "profile", targetsWeek: "2027-01-04" });
    const now = await screen.findByRole("button", { name: "This week, from Feb 1, 2027" });
    expect(now).toHaveAttribute("aria-pressed", "true");
  });

  it("opens the first tab when it names none that there is", async () => {
    openAt({ tab: "secrets" });
    await isOpen("Programme");
  });
});

describe("a person who may not see it", () => {
  it.each([
    ["another coach's client", 404, "CLIENT_NOT_FOUND", /^This person is not your client/],
    ["someone who is no coach", 403, "NOT_A_COACH", /^Only a coach/],
    ["an address that is no id", 400, "BAD_REQUEST", /^This person is not your client/],
  ])("%s gets one sentence and the way back", async (_, status, code, sentence) => {
    open({ "coach.clients.get": () => refuse(status, code) });
    expect(await screen.findByText(sentence)).toBeVisible();
    expect(screen.getByRole("link", { name: "All clients" })).toHaveAttribute("href", "/coach/clients");
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("tab")).toBeNull();
  });

  it("a visitor is asked to sign in, and nothing is read", () => {
    auth.session = { status: "unauthenticated", reason: "signed-out", data: null };
    const { request } = open({});
    expect(screen.getByText("Sign in to see this client.")).toBeVisible();
    expect(request).not.toHaveBeenCalled();
  });

  it("a failed read can be tried again", async () => {
    let down = true;
    open({
      "coach.clients.get": () => {
        if (down) throw new Error("down");
        return ines;
      },
    });
    const retry = await screen.findByRole("button", { name: "Try again" });
    down = false;
    await userEvent.click(retry);
    expect(await screen.findByText("ines@people.invalid")).toBeVisible();
  });
});

describe("the text of the page", () => {
  it("comes from the messages", async () => {
    open(
      { "coach.clients.get": () => ({ ...ines, name: null }) },
      { wrapper: Marked }
    );
    expect(await screen.findByRole("heading", { name: "⟦Client⟧" })).toBeVisible();
    expect(
      untranslatedText(["ines@people.invalid", "Feb 1, 2027", "Monday"])
    ).toEqual([]);
  });

  it("is Portuguese for a Portuguese coach", async () => {
    open({ "coach.clients.get": () => ines }, { wrapper: Portuguese });
    expect(await screen.findByText("01/02/2027")).toBeVisible();
    expect(screen.getByText("segunda-feira")).toBeVisible();
    expect(screen.getByRole("button", { name: "Terminar acompanhamento" })).toBeVisible();
  });
});

describe("the tabs", () => {
  const panel = (name: string) =>
    function Panel({ clientId }: { clientId: string }) {
      return <p>{`${name} of ${clientId}`}</p>;
    };

  it("are the entries of the list, and open a panel when it is first chosen", async () => {
    render(
      <ClientTabs
        clientId="c-ines"
        tabs={[
          { id: "one", label: "back", Panel: panel("One") },
          { id: "two", label: "unnamed", Panel: panel("Two") },
        ]}
      />,
      { wrapper: English }
    );
    expect(screen.getByText("One of c-ines")).toBeVisible();
    // Its queries would start.
    expect(screen.queryByText("Two of c-ines")).toBeNull();
    await userEvent.click(screen.getByRole("tab", { name: "Client" }));
    expect(screen.getByText("Two of c-ines")).toBeVisible();
    expect(screen.getByText("One of c-ines")).not.toBeVisible();
  });

  it("keep what was typed while another one is open", async () => {
    renderWithApi(
      <ClientTabs
        clientId="c-ines"
        tabs={[
          { id: "profile", label: "profile", Panel: ProfileTab },
          { id: "other", label: "unnamed", Panel: panel("Other") },
        ]}
      />,
      { "coach.clients.profile": () => profile }
    );
    await userEvent.type(await screen.findByLabelText("Private notes"), "Prefere manhãs");
    await userEvent.type(screen.getByLabelText("Steps per day"), "8000");
    await userEvent.click(screen.getByRole("tab", { name: "Client" }));
    expect(screen.getByText("Other of c-ines")).toBeVisible();
    expect(screen.queryByRole("textbox")).toBeNull();
    await userEvent.click(screen.getByRole("tab", { name: "Profile" }));
    expect(screen.getByLabelText("Private notes")).toBeVisible();
    expect(screen.getByLabelText("Private notes")).toHaveValue("Prefere manhãs");
    expect(screen.getByLabelText("Steps per day")).toHaveValue("8000");
  });
});
