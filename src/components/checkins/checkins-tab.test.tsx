import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";

import { toast } from "@/components/ui/toast";
import { refuse, renderWithApi, type Handlers } from "@/test/api";
import { checkinServer, down, NO_DAY, NO_TARGETS } from "@/test/checkins";
import { Marked, Portuguese, untranslatedText } from "@/test/locale";
import { CheckinsTab } from "./checkins-tab";

beforeEach(() => void toast.dismiss());
const user = userEvent.setup();

/** A client since Thursday 28 January. For them it is Wednesday 3 February. */
function coached() {
  const server = checkinServer({
    sharedFrom: "2027-01-28",
    today: "2027-02-03",
    targets: { ...NO_TARGETS, steps: 9000 },
  });
  server.days.set("2027-01-29", { ...NO_DAY, weightKg: 81, steps: 7000 });
  server.days.set("2027-02-01", { ...NO_DAY, weightKg: 80.25, steps: 8000, cardioMinutes: 0 });
  server.days.set("2027-02-02", NO_DAY);
  server.weeklies.set("2027-01-25", {
    adherence: 8, hunger: 4, sleepQuality: 7, energy: 6, stress: 0, drive: 9, summary: "Semana calma",
  });
  return server;
}
const open = (
  server = coached(),
  handlers: Handlers = {},
  options?: Parameters<typeof renderWithApi>[2]
) =>
  renderWithApi(
    <CheckinsTab clientId="c-ines" />,
    {
      "coach.clients.get": () => ({
        name: "Ines Fictícia",
        email: "ines@people.invalid",
        startDate: "2027-01-28",
        checkinWeekday: 1,
      }),
      "coach.checkins.week": ({ date }: { date: string | null }) => {
        server.broken.read?.();
        return { ...server.clientWeek(date ?? "2027-02-03"), changedAt: "2027-02-02T08:30:00.000Z" };
      },
      ...handlers,
    },
    options
  );
const title = (range: string) =>
  waitFor(() =>
    expect(
      screen.getByRole("heading", { name: /^Week of/ }).textContent?.replace(/\s/g, " ")
    ).toBe(`Week of ${range}`)
  );
const earlier = () => screen.findByRole("button", { name: "Week before" });
const later = () => screen.findByRole("button", { name: "Week after" });

describe("what a coach sees of a client's check-ins", () => {
  it("starts with the week it is for the client", async () => {
    const { request } = open();
    await title("Feb 1 – 7, 2027");
    expect(request).toHaveBeenCalledWith("coach.checkins.week", { clientId: "c-ines", date: null });
    expect(screen.getByText("-0.75 kg")).toBeVisible();
    expect(screen.getByText(/^Last changed on Feb 2, 2027/)).toBeVisible();
    expect(screen.getByText("Not sent yet.")).toBeVisible();
    expect(await later()).toBeDisabled();
    // The week is not over, so nothing is met or missed yet.
    expect(screen.queryByText(/^(Met|Not met)$/)).toBeNull();
  });

  it("lists the days that hold something, with every value of them", async () => {
    open();
    const days = await screen.findByRole("table", { name: "Days" });
    const [, ...rows] = within(days).getAllByRole("row");
    expect(rows).toHaveLength(1);
    expect(within(rows[0]).getByRole("rowheader")).toHaveTextContent("Monday, February 1");
    const cells = within(rows[0]).getAllByRole("cell").map(({ textContent }) => textContent);
    expect(cells[0]).toContain("80.25 kg");
    expect(cells[6]).toContain("8000");
    // A zero is an answer. A dash is none.
    expect(cells[7]).toContain("0 min");
    expect(cells[1]).toContain("—");
  });

  it("goes back to the week in which the coaching started, and no further", async () => {
    open();
    await user.click(await earlier());
    await title("Jan 25 – 31, 2027");
    expect(screen.getByText("Not met")).toBeVisible();
    expect(screen.getByText("Semana calma")).toBeVisible();
    expect(screen.getByText("Adherence to the plan").nextSibling).toHaveTextContent("8");
    expect(screen.getByText("Stress").nextSibling).toHaveTextContent("0");
    expect(await earlier()).toBeDisabled();
    await user.click(await later());
    await title("Feb 1 – 7, 2027");
  });

  it("reads both weeks again when the coach comes back to the window", async () => {
    const server = coached();
    open(server);
    const comeBack = () => act(() => void window.dispatchEvent(new Event("visibilitychange")));
    await title("Feb 1 – 7, 2027");
    server.days.set("2027-02-03", { ...NO_DAY, steps: 4321 });
    comeBack();
    expect(await screen.findByText("4321")).toBeVisible();
    await user.click(await earlier());
    await title("Jan 25 – 31, 2027");
    server.days.set("2027-01-30", { ...NO_DAY, steps: 6789 });
    comeBack();
    expect(await screen.findByText("6789")).toBeVisible();
  });

  it("says that nothing is logged in an empty week", async () => {
    open(checkinServer({ sharedFrom: "2027-01-28" }), {
      "coach.checkins.week": () => checkinServer().clientWeek("2027-02-03"),
    });
    expect(await screen.findByText("No day is logged in this week.")).toBeVisible();
    expect(screen.queryByText(/Last changed/)).toBeNull();
  });

  it("shows nothing any more once the coaching has ended", async () => {
    let ended = false;
    const server = coached();
    open(server, {
      "coach.checkins.week": ({ date }: { date: string | null }) =>
        ended ? refuse(404, "CLIENT_NOT_FOUND") : server.clientWeek(date ?? "2027-02-03"),
    });
    await title("Feb 1 – 7, 2027");
    ended = true;
    await user.click(await earlier());
    expect(await screen.findByText("This person is not your client, or the coaching has ended.")).toBeVisible();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("offers to try again when it could not be read", async () => {
    const server = coached();
    server.broken.read = down;
    open(server);
    expect(await screen.findByText("Could not load these check-ins.")).toBeVisible();
    server.broken = {};
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await title("Feb 1 – 7, 2027");
  });

  it("is in Portuguese", async () => {
    open(undefined, {}, { wrapper: Portuguese });
    expect(await screen.findByText("Ainda não enviado.")).toBeVisible();
    expect(screen.getByText("-0,75 kg")).toBeVisible();
    expect(screen.getByRole("rowheader")).toHaveTextContent("segunda-feira, 1 de fevereiro");
  });

  it("takes every word from the messages", async () => {
    open(undefined, {}, { wrapper: Marked });
    await user.click(await screen.findByRole("button", { name: /Week before/ }));
    await screen.findByText("Semana calma");
    expect(untranslatedText(["Semana calma", "Friday, January 29"])).toEqual([]);
  });
});
