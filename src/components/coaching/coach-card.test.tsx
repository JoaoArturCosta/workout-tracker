import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { toast } from "@/components/ui/toast";
import { refuse, renderWithApi, type Handlers } from "@/test/api";
import { Marked, Portuguese, untranslatedText } from "@/test/locale";
import { CoachCard } from "./coach-card";

vi.mock("@/lib/session-client", () => ({
  useSession: () => ({ status: "authenticated", data: { user: { id: "me" } } }),
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => (
    <a href={to}>{children}</a>
  ),
}));

const coached = {
  coach: null,
  relationship: {
    relationshipId: "r-me",
    coachName: "Rui Fictício",
    startDate: "2027-02-01",
    checkinWeekday: 1,
  },
};
const alone = { coach: null, relationship: null };
const down = () => {
  throw new Error("down");
};

const stored = new Map<string, string>();
beforeEach(() => {
  toast.dismiss();
  stored.clear();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  });
});

const open = (
  status: () => unknown,
  {
    userId = "me",
    handlers = {},
    ...options
  }: { userId?: string; handlers?: Handlers } & Parameters<typeof renderWithApi>[2] = {}
) =>
  renderWithApi(
    <CoachCard userId={userId} />,
    { "coaching.status": status, ...handlers },
    options
  );
const asked = ({ request }: ReturnType<typeof open>) =>
  waitFor(() => expect(request).toHaveBeenCalled());

describe("the card of a person's coach", () => {
  it("shows who it is and the terms", async () => {
    open(() => coached);
    expect(await screen.findByRole("heading", { name: "Your coach" })).toBeVisible();
    expect(screen.getByText("Rui Fictício")).toBeVisible();
    expect(screen.getByText("Feb 1, 2027")).toBeVisible();
    expect(screen.getByText("Monday")).toBeVisible();
    expect(screen.getByRole("link", { name: "Your profile" })).toHaveAttribute("href", "/profile");
  });

  it("ends the coaching only after a yes, and goes away", async () => {
    let status: object = coached;
    const user = userEvent.setup();
    const { request } = open(() => status, {
      handlers: {
        "coaching.end": () => {
          status = alone;
          return { ok: true };
        },
      },
    });
    await user.click(await screen.findByRole("button", { name: "End coaching" }));
    const question = await screen.findByRole("alertdialog");
    expect(question).toHaveTextContent("Rui Fictício loses access to your data at once.");
    expect(request).not.toHaveBeenCalledWith("coaching.end", expect.anything());
    await user.click(within(question).getByRole("button", { name: "End coaching" }));
    await waitFor(() => expect(screen.queryByText("Rui Fictício")).toBeNull());
    expect(request).toHaveBeenCalledWith("coaching.end", { relationshipId: "r-me" });
  });

  it("says why it could not end, and reads the coaching again", async () => {
    let status: object = coached;
    const user = userEvent.setup();
    open(() => status, {
      handlers: {
        "coaching.end": () => {
          status = alone;
          return refuse(404, "RELATIONSHIP_NOT_FOUND");
        },
      },
    });
    await user.click(await screen.findByRole("button", { name: "End coaching" }));
    const question = await screen.findByRole("alertdialog");
    await user.click(within(question).getByRole("button", { name: "End coaching" }));
    expect(await screen.findByText(/^This coaching no longer exists/)).toBeVisible();
    await waitFor(() => expect(screen.queryByText("Rui Fictício")).toBeNull());
  });
});

describe("when the server does not say", () => {
  it("is silent for a person this device never saw with a coach", async () => {
    await asked(open(down));
    // Time for the failure to arrive.
    await new Promise((done) => setTimeout(done, 20));
    expect(document.body).not.toHaveTextContent("coaching");
  });

  it("says so, and tries again, for one it did", async () => {
    const first = open(() => coached);
    await screen.findByText("Rui Fictício");
    first.unmount();

    let status = down as () => unknown;
    open(() => status());
    const retry = await screen.findByRole("button", { name: "Try again" });
    expect(screen.getByText("Could not load your coaching.")).toBeVisible();
    status = () => coached;
    await userEvent.click(retry);
    expect(await screen.findByText("Rui Fictício")).toBeVisible();
  });

  it("does not mix up two accounts on one device", async () => {
    const first = open(() => coached);
    await screen.findByText("Rui Fictício");
    first.unmount();
    await asked(open(down, { userId: "someone-else" }));
    await new Promise((done) => setTimeout(done, 20));
    expect(document.body).not.toHaveTextContent("coaching");
  });

  it("forgets a coaching that ended", async () => {
    const first = open(() => coached);
    await screen.findByText("Rui Fictício");
    first.unmount();
    const second = open(() => alone);
    await waitFor(() => expect(stored.size).toBe(0));
    second.unmount();
    await asked(open(down));
    await new Promise((done) => setTimeout(done, 20));
    expect(document.body).not.toHaveTextContent("coaching");
  });

  it("works where storage is blocked", async () => {
    const blocked = () => {
      throw new Error("blocked");
    };
    vi.stubGlobal("localStorage", { getItem: blocked, setItem: blocked, removeItem: blocked });
    open(() => coached);
    expect(await screen.findByText("Rui Fictício")).toBeVisible();
  });
});

it("shows nothing to a person without a coach", async () => {
  await asked(open(() => alone));
  await new Promise((done) => setTimeout(done, 20));
  expect(document.body).toHaveTextContent(/^$/);
});

it("takes its text from the messages, in both languages", async () => {
  const { unmount } = open(() => coached, { wrapper: Marked });
  await screen.findByText("⟦Your coach⟧");
  expect(untranslatedText(["Rui Fictício", "Feb 1, 2027", "Monday"])).toEqual([]);
  unmount();
  open(() => coached, { wrapper: Portuguese });
  expect(await screen.findByText("O teu treinador")).toBeVisible();
  expect(screen.getByText("segunda-feira")).toBeVisible();
});
