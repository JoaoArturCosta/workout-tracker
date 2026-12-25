import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { toast } from "@/components/ui/toast";
import { signIn } from "@/lib/session-client";
import { refuse, renderWithApi, type Handlers } from "@/test/api";
import { Marked, Portuguese, untranslatedText } from "@/test/locale";
import type { RouterOutputs } from "@/lib/trpc";
import InvitePage from "./invite";

const auth = vi.hoisted(() => ({ session: {} as Record<string, unknown> }));
const navigate = vi.hoisted(() => vi.fn());
const inApp = vi.hoisted(() => ({ value: false }));
vi.mock("@/lib/session-client", () => ({
  signIn: vi.fn(async () => true),
  useSession: () => auth.session,
}));
vi.mock("@/lib/in-app-browser", () => ({ openedInApp: () => inApp.value }));
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => navigate,
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => (
    <a href={to}>{children}</a>
  ),
}));

type Invite = RouterOutputs["coaching"]["invite"]["read"];
const terms = { startDate: "2027-02-01", checkinWeekday: 1 };
const invite = (viewer: Invite["viewer"] = null, values: Partial<Invite> = {}): Invite => ({
  coachName: "Rui Fictício",
  consentVersion: "2027-01",
  viewer,
  ...terms,
  ...values,
});
const mine = { problem: null, returning: false } as const;
const coached = {
  coach: null,
  relationship: { relationshipId: "r", coachName: "Rui Fictício", ...terms },
};
const alone = { coach: null, relationship: null };

const signedOut = { status: "unauthenticated", reason: "signed-out", data: null };
const signedIn = {
  status: "authenticated",
  data: { user: { id: "me", email: "ines@people.invalid" } },
};
beforeEach(() => {
  vi.clearAllMocks();
  toast.dismiss();
  auth.session = signedOut;
  inApp.value = false;
  window.history.replaceState(null, "", "/invite/token");
});

const open = (handlers: Handlers, options?: Parameters<typeof renderWithApi>[2]) =>
  renderWithApi(
    <InvitePage token="token" />,
    { "coaching.status": () => alone, ...handlers },
    options
  );
const SIGN_IN = { name: "Sign in with Google" };
const accept = () => screen.getByRole("button", { name: "Accept invite" });
const agree = () => screen.getByRole("checkbox", { name: /^I agree to share this/ });

describe("signed out", () => {
  it("shows the coach, the terms and what will be shared, and signs in", async () => {
    const { request } = open({ "coaching.invite.read": () => invite() });
    expect(await screen.findByRole("heading", { level: 1 })).toHaveTextContent(
      "Invite from Rui Fictício"
    );
    expect(request).toHaveBeenCalledExactlyOnceWith("coaching.invite.read", { token: "token" });
    expect(screen.getByText("Feb 1, 2027")).toBeVisible();
    expect(screen.getByText("Monday")).toBeVisible();
    expect(screen.getByText(/allergies, foods you avoid/)).toBeVisible();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.getByRole("group", { name: "Language" })).toBeVisible();
    await userEvent.click(screen.getByRole("button", SIGN_IN));
    expect(signIn).toHaveBeenCalledExactlyOnceWith(undefined);
  });

  it("asks for another browser inside an app, and still offers to try", async () => {
    inApp.value = true;
    const user = userEvent.setup();
    open({ "coaching.invite.read": () => invite() });
    expect(await screen.findByText("Open this page in Safari or Chrome")).toBeVisible();
    expect(screen.queryByRole("button", SIGN_IN)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Copy link" }));
    expect(await navigator.clipboard.readText()).toBe(window.location.href);
    await user.click(screen.getByRole("button", { name: "Try to sign in here anyway" }));
    expect(signIn).toHaveBeenCalledOnce();
  });

  it.each([
    ["INVITE_NOT_VALID", 404, /does not work/],
    ["INVITE_EXPIRED", 412, /has expired/],
  ])("explains %s, and offers to sign in", async (code, status, text) => {
    open({ "coaching.invite.read": () => refuse(status, code) });
    expect(await screen.findByText(text)).toBeVisible();
    expect(screen.getByRole("button", SIGN_IN)).toBeVisible();
  });

  it("offers to try again when the invite could not be read", async () => {
    let down = true;
    open({
      "coaching.invite.read": () => {
        if (down) throw new Error("down");
        return invite();
      },
    });
    const again = await screen.findByRole("button", { name: "Try again" });
    down = false;
    await userEvent.click(again);
    expect(await screen.findByText("Invite from Rui Fictício")).toBeVisible();
  });

  it("needs a connection", async () => {
    auth.session = { status: "unauthenticated", reason: "unreachable", data: null };
    const { request } = open({});
    expect(await screen.findByText(/opens only with a connection/)).toBeVisible();
    expect(request).not.toHaveBeenCalled();
  });
});

describe("signed in", () => {
  beforeEach(() => {
    auth.session = signedIn;
  });

  it("accepts what the page showed, once the person agrees", async () => {
    const { request } = open({
      "coaching.invite.read": () => invite(mine),
      "coaching.invite.accept": () => ({ coachName: "Rui Fictício" }),
    });
    expect(await screen.findByRole("checkbox")).not.toBeChecked();
    expect(screen.getByText("Signed in as ines@people.invalid")).toBeVisible();
    expect(accept()).toBeDisabled();
    await userEvent.click(agree());
    await userEvent.click(accept());
    expect(request).toHaveBeenCalledWith("coaching.invite.accept", {
      token: "token",
      consentVersion: "2027-01",
      ...terms,
      locale: "en",
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
    await waitFor(() =>
      expect(navigate).toHaveBeenCalledExactlyOnceWith({ to: "/profile", replace: true })
    );
  });

  it("tells a former client what becomes visible again", async () => {
    open({ "coaching.invite.read": () => invite({ problem: null, returning: true }) });
    expect(await screen.findByText(/^You worked with Rui Fictício before/)).toBeVisible();
  });

  it.each([
    ["OWN_INVITE", "You can't accept your own invite."],
    ["INVITE_FOR_ANOTHER_ACCOUNT", /^This invite is for another account/],
    ["HAS_COACH", /^You already have a coach/],
    ["FORMER_CLIENT", /^You worked with this coach before. Ask for a new invite/],
  ] as const)("refuses %s before anything can be ticked", async (problem, text) => {
    open({ "coaching.invite.read": () => invite({ problem, returning: false }) });
    expect(await screen.findByText(text)).toBeVisible();
    expect(screen.queryByRole("checkbox")).toBeNull();
    // Signing in on top of a session would join the two Google accounts.
    expect(screen.queryByRole("button", SIGN_IN)).toBeNull();
  });

  it.each(["INVITE_NOT_VALID", "INVITE_EXPIRED"])(
    "names the coach when the link of an accepted invite gives %s",
    async (code) => {
      open({
        "coaching.invite.read": () => refuse(404, code),
        "coaching.status": () => coached,
      });
      expect(
        await screen.findByText("You are already coached by Rui Fictício")
      ).toBeVisible();
      expect(screen.getByText("Open the app")).toHaveAttribute("href", "/");
      expect(screen.queryByText(/does not work|has expired/)).toBeNull();
    }
  );

  it("shows the coaching when an accept worked and its answer was lost", async () => {
    let accepted = false;
    open({
      "coaching.invite.read": () => (accepted ? refuse(404, "INVITE_NOT_VALID") : invite(mine)),
      "coaching.status": () => (accepted ? coached : alone),
      "coaching.invite.accept": () => {
        accepted = true;
        throw new Error("connection reset");
      },
    });
    await screen.findByText("Invite from Rui Fictício");
    await userEvent.click(agree());
    await userEvent.click(accept());
    expect(await screen.findByText("You are already coached by Rui Fictício")).toBeVisible();
    expect(navigate).not.toHaveBeenCalled();
  });

  it("shows the new terms and asks again when the coach changed them", async () => {
    let startDate = terms.startDate;
    open({
      "coaching.invite.read": () => invite(mine, { startDate }),
      "coaching.invite.accept": () => {
        startDate = "2027-02-08";
        return refuse(409, "INVITE_CHANGED");
      },
    });
    await screen.findByText("Feb 1, 2027");
    await userEvent.click(agree());
    await userEvent.click(accept());
    expect(await screen.findByText(/^Your coach changed this invite/)).toBeVisible();
    expect(await screen.findByText("Feb 8, 2027")).toBeVisible();
    expect(agree()).not.toBeChecked();
    expect(accept()).toBeDisabled();
  });

  it("does not take consent to a text that is no longer the current one", async () => {
    open({ "coaching.invite.read": () => invite(mine, { consentVersion: "2027-02" }) });
    expect(await screen.findByText(/^This page is out of date/)).toBeVisible();
    expect(screen.queryByRole("checkbox")).toBeNull();
  });
});

describe("the text of the page", () => {
  it("comes from the messages, signed in and out", async () => {
    const allowed = ["English", "Português", "Feb 1, 2027", "Monday"];
    open({ "coaching.invite.read": () => invite() }, { wrapper: Marked });
    await screen.findByText(/Invite from/);
    expect(untranslatedText(allowed)).toEqual([]);
    auth.session = signedIn;
    open({ "coaching.invite.read": () => invite(mine) }, { wrapper: Marked });
    await screen.findByRole("checkbox");
    expect(untranslatedText(allowed)).toEqual([]);
  });

  it("names the day in Portuguese", async () => {
    open({ "coaching.invite.read": () => invite() }, { wrapper: Portuguese });
    expect(await screen.findByText("segunda-feira")).toBeVisible();
    expect(screen.getByText("01/02/2027")).toBeVisible();
  });
});
