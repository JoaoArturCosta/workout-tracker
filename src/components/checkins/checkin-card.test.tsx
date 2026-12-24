import { act, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { refuse, renderWithApi, type Handlers } from "@/test/api";
import { checkinServer, down, NO_DAY } from "@/test/checkins";
import { Marked, Portuguese, untranslatedText } from "@/test/locale";
import { CheckinCard } from "./checkin-card";

vi.mock("@/lib/session-client", () => ({
  useSession: () => ({ status: "authenticated", data: { user: { id: "me" } } }),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => (
    <a href={to}>{children}</a>
  ),
}));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2027-02-03T09:00:00"));
});
afterEach(() => vi.useRealTimers());

const coached = {
  coach: null,
  relationship: { relationshipId: "r", coachName: "Rui Fictício", startDate: "2027-02-01", checkinWeekday: 1 },
};
const open = (
  server: ReturnType<typeof checkinServer>,
  handlers: Handlers = {},
  options?: Parameters<typeof renderWithApi>[2]
) =>
  renderWithApi(
    <CheckinCard />,
    { ...server.handlers(), "coaching.status": () => coached, ...handlers },
    options
  );
const link = () => screen.findByRole("link", { name: "Open check-in" });

describe("the check-in card on home", () => {
  it("says that today is not logged, and leads to the page", async () => {
    const server = checkinServer();
    // Yesterday is, and today every value was cleared.
    server.days.set("2027-02-02", { ...NO_DAY, steps: 9000 });
    server.days.set("2027-02-03", NO_DAY);
    open(server);
    expect(await screen.findByText("You have not logged today yet.")).toBeVisible();
    expect(await link()).toHaveAttribute("href", "/check-in");
  });

  it("says that today is logged, until the next day", async () => {
    const server = checkinServer();
    server.days.set("2027-02-03", { ...NO_DAY, steps: 0 });
    open(server);
    expect(await screen.findByText("Today is logged.")).toBeVisible();
    vi.setSystemTime(new Date("2027-02-04T07:00:00"));
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    expect(await screen.findByText("You have not logged today yet.")).toBeVisible();
  });

  it("is only for a person with a coach, and asks nothing for the others", async () => {
    const { request } = open(checkinServer(), {
      "coaching.status": () => ({ coach: null, relationship: null }),
    });
    await waitFor(() => expect(request).toHaveBeenCalledWith("coaching.status", undefined));
    await act(async () => {});
    expect(screen.queryByText("Your check-in")).toBeNull();
    expect(request).not.toHaveBeenCalledWith("checkin.week", expect.anything());
  });

  it("goes away when the coaching has ended", async () => {
    const { request } = open(checkinServer(), {
      "checkin.week": () => refuse(404, "RELATIONSHIP_NOT_FOUND"),
    });
    await waitFor(() => expect(request).toHaveBeenCalledWith("checkin.week", expect.anything()));
    await waitFor(() => expect(screen.queryByText("Your check-in")).toBeNull());
  });

  it("does not claim anything about today when it could not be read", async () => {
    const server = checkinServer();
    server.broken.read = down;
    open(server);
    expect(await screen.findByText("Could not load your check-in.")).toBeVisible();
    expect(screen.queryByText(/today/i)).toBeNull();
    expect(await link()).toBeVisible();
  });

  it("is in Portuguese", async () => {
    open(checkinServer(), {}, { wrapper: Portuguese });
    expect(await screen.findByText("Ainda não registaste o dia de hoje.")).toBeVisible();
  });

  it("takes every word from the messages", async () => {
    open(checkinServer(), {}, { wrapper: Marked });
    await screen.findByRole("link");
    expect(untranslatedText()).toEqual([]);
  });
});
