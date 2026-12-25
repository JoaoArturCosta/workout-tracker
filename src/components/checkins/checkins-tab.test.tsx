import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { toast } from "@/components/ui/toast";
import { refuse, renderWithApi, type Handlers } from "@/test/api";
import { down, NO_DAY } from "@/test/checkins";
import { Marked, Portuguese, untranslatedText } from "@/test/locale";
import { reviewedClient, reviewHandlers } from "@/test/reviews";
import { CheckinsTab } from "./checkins-tab";

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    to,
    params,
  }: {
    children: React.ReactNode;
    to: string;
    params: Record<string, string>;
  }) => <a href={to.replace(/\$(\w+)/g, (_, name: string) => params[name])}>{children}</a>,
}));

beforeEach(() => void toast.dismiss());
const user = userEvent.setup();

/** A client since Thursday 28 January. For them it is Wednesday 3 February. */
function coached(startDate = "2027-01-28") {
  const client = reviewedClient({ startDate, workouts: 2 });
  client.days.set("2027-01-29", { ...NO_DAY, weightKg: 81, caloriesKcal: 2100, steps: 7000 });
  client.days.set("2027-01-30", { ...NO_DAY, weightKg: 80, steps: 8000 });
  client.days.set("2027-02-01", { ...NO_DAY, weightKg: 80.25 });
  const week = { clientId: "c-ines", weekStart: "2027-01-25" };
  client.mark({ ...week, was: "", text: "Boa", version: client.reviewWeek("2027-01-25").version });
  return client;
}
const open = (
  client = coached(),
  handlers: Handlers = {},
  options?: Parameters<typeof renderWithApi>[2]
) =>
  renderWithApi(
    <CheckinsTab clientId="c-ines" />,
    { ...reviewHandlers({ "c-ines": client }), ...handlers },
    options
  );
/** Each row as its cells, the week first. */
const rows = async (name = "Weeks") => {
  const table = await screen.findByRole("table", { name });
  const [, ...all] = within(table).getAllByRole("row");
  return all.map((row) => [...row.children].map(({ textContent }) => textContent));
};

describe("the weeks of a client", () => {
  it("are listed with their averages and whether they were reviewed, the newest first", async () => {
    open();
    expect(await rows()).toEqual([
      ["Feb 1", "80.25", "—", "—", "2", "Not reviewed"],
      ["Jan 25", "80.50", "2100", "7500", "2", "Reviewed"],
    ]);
    expect(screen.getByRole("link", { name: "Jan 25" })).toHaveAttribute(
      "href",
      "/coach/clients/c-ines/weeks/2027-01-25"
    );
    // The first of them is when the coaching started.
    expect(screen.queryByRole("button", { name: "Earlier weeks" })).toBeNull();
  });

  it("go back to the start of the coaching, eight at a time", async () => {
    const client = coached("2026-11-02");
    const { request } = open(client);
    expect(await rows()).toHaveLength(8);
    await user.click(screen.getByRole("button", { name: "Earlier weeks" }));
    await waitFor(async () => expect(await rows()).toHaveLength(14));
    const weeks = (await rows()).map(([week]) => week);
    expect(weeks.slice(6, 10)).toEqual(["Dec 21", "Dec 14", "Dec 7", "Nov 30"]);
    expect(weeks.at(-1)).toBe("Nov 2");
    expect(request).toHaveBeenCalledWith("coach.reviews.week", { clientId: "c-ines", date: "2026-12-07" });
    expect(screen.queryByRole("button", { name: "Earlier weeks" })).toBeNull();
  });

  it("are read again when the coach comes back to the window", async () => {
    const client = coached();
    open(client);
    await rows();
    client.days.set("2027-02-02", { ...NO_DAY, steps: 4321 });
    act(() => void window.dispatchEvent(new Event("visibilitychange")));
    expect(await screen.findByText("4321")).toBeVisible();
  });

  it("do not stay in the cache after the coach leaves them", async () => {
    const { queryClient, show } = open();
    await rows();
    const kept = () =>
      JSON.stringify(queryClient.getQueryCache().getAll().map(({ state }) => state.data ?? null));
    expect(kept()).toContain("80.25");
    show(<p>another page</p>);
    await waitFor(() => expect(kept()).not.toContain("80.25"));
  });

  it("are gone once the coaching has ended", async () => {
    const client = coached();
    let ended = false;
    const { queryClient } = open(client, {
      "coach.reviews.week": () =>
        ended ? refuse(404, "CLIENT_NOT_FOUND") : client.reviewWeek(null),
    });
    await rows();
    ended = true;
    await act(() => queryClient.refetchQueries());
    expect(await screen.findByText("This person is not your client, or the coaching has ended.")).toBeVisible();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("can be read again after a failure, also the earlier ones", async () => {
    const client = coached("2026-11-02");
    const { "coach.reviews.week": answer } = reviewHandlers({ "c-ines": client });
    let broken = true;
    open(client, {
      "coach.reviews.week": (input: Parameters<typeof answer>[0]) => (broken ? down() : answer(input)),
    });
    expect(await screen.findByText("Could not load these check-ins.")).toBeVisible();
    broken = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await rows()).toHaveLength(8);
    broken = true;
    await user.click(screen.getByRole("button", { name: "Earlier weeks" }));
    expect(await screen.findByText("Could not load these check-ins.")).toBeVisible();
    expect(await rows()).toHaveLength(8);
    broken = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(async () => expect(await rows()).toHaveLength(14));
  });

  it("are in Portuguese", async () => {
    open(undefined, {}, { wrapper: Portuguese });
    expect((await rows("Semanas"))[1]).toEqual(["25/01", "80,50", "2100", "7500", "2", "Revista"]);
  });

  it("take every word from the messages", async () => {
    open(coached("2026-11-02"), {}, { wrapper: Marked });
    await screen.findByRole("table");
    expect(untranslatedText(["Jan", "Feb", "Dec"])).toEqual([]);
  });
});
