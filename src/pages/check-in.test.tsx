import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CheckinDrafts } from "@/components/checkins/drafts";
import { toast } from "@/components/ui/toast";
import { refuse, renderWithApi, type Handlers } from "@/test/api";
import { checkinServer, down, NO_DAY, NO_TARGETS, refused } from "@/test/checkins";
import { Marked, Portuguese, untranslatedText } from "@/test/locale";
import CheckInPage from "./check-in";

const auth = vi.hoisted(() => ({ session: {} as object }));
vi.mock("@/lib/session-client", () => ({
  signIn: vi.fn(async () => true),
  useSession: () => auth.session,
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => (
    <a href={to}>{children}</a>
  ),
}));

/** Moves the clock of the device. 3 February 2027 is a Wednesday. */
const itIs = (time: string) => vi.setSystemTime(new Date(`${time}:00`));

const user = userEvent.setup();
beforeEach(() => {
  toast.dismiss();
  vi.useFakeTimers({ toFake: ["Date"] });
  itIs("2027-02-03T09:00");
  auth.session = { status: "authenticated", data: { user: { id: "me" } } };
});
afterEach(() => vi.useRealTimers());

const page = <CheckinDrafts><CheckInPage /></CheckinDrafts>;
const open = (
  server: ReturnType<typeof checkinServer>,
  options?: Parameters<typeof renderWithApi>[2],
  handlers: Handlers = {}
) => renderWithApi(page, { ...server.handlers(), ...handlers }, options);
const sent = ({ request }: ReturnType<typeof open>, path = "checkin.saveDay") =>
  request.mock.calls.filter(([called]) => called === path).map(([, input]) => input);

/** What a save names of the page: the coaching, and that nothing was sent yet. */
const FIRST = { relationshipId: "00000000-0000-4000-8000-000000000001", updatedAt: null };
const NEXT_COACH = "00000000-0000-4000-8000-000000000002";

const field = (name: string) => screen.findByLabelText(name);
const day = (name: string | RegExp) => screen.findByRole("button", { name });
const save = (date: string) => screen.findByRole("button", { name: `Save ${date}` });
/** As in a browser, where the event also reaches the window. */
const comeBack = () =>
  act(() => void document.dispatchEvent(new Event("visibilitychange", { bubbles: true })));

describe("the days to log", () => {
  it("are the ones the server says are open, with today chosen", async () => {
    const server = checkinServer();
    server.days.set("2027-02-01", { ...NO_DAY, steps: 0 });
    server.days.set("2027-02-02", NO_DAY);
    open(server);
    const strip = await screen.findByRole("group", { name: "Day" });
    await day("Monday, February 1, logged");
    expect(within(strip).getAllByRole("button").map((button) => button.getAttribute("aria-label"))).toEqual([
      "Monday, January 25",
      "Tuesday, January 26",
      "Wednesday, January 27",
      "Thursday, January 28",
      "Friday, January 29",
      "Saturday, January 30",
      "Sunday, January 31",
      "Monday, February 1, logged",
      "Tuesday, February 2",
      "Wednesday, February 3",
    ]);
    expect(await day("Wednesday, February 3")).toHaveAttribute("aria-pressed", "true");
    expect(await save("Wednesday, February 3")).toBeDisabled();
  });

  it("start with the new day when the phone was left open overnight", async () => {
    open(checkinServer());
    await save("Wednesday, February 3");
    itIs("2027-02-04T07:00");
    comeBack();
    expect(await save("Thursday, February 4")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Save Wednesday, February 3" })).toBeNull();
  });

  it("keep the chosen one while it holds unsaved values, also on a new day", async () => {
    const server = checkinServer();
    const view = open(server);
    await user.type(await field("Steps"), "9000");
    itIs("2027-02-04T00:10");
    comeBack();
    await day("Thursday, February 4");
    expect(await field("Steps")).toHaveValue("9000");
    await user.click(await save("Wednesday, February 3"));
    await waitFor(() => expect(sent(view)).toEqual([{ date: "2027-02-03", values: { steps: 9000 } }]));
    // It stays on the day that was saved, to see it.
    await day("Wednesday, February 3, logged");
    expect(await save("Wednesday, February 3")).toBeDisabled();
  });

  it("follow the date of the server when the clock of the device is wrong", async () => {
    const server = checkinServer();
    const week = server.handlers()["checkin.week"];
    itIs("2031-06-10T09:00");
    open(server, undefined, {
      "checkin.week": ({ date }: { date: string }) => week({ date, today: "2027-02-03" }),
    });
    server.days.set("2027-02-03", { ...NO_DAY, steps: 700 });
    expect(await field("Steps")).toHaveValue("700");
    expect(await save("Wednesday, February 3")).toBeVisible();
  });

  it("say which ones the coach does not see", async () => {
    open(checkinServer({ sharedFrom: "2027-01-28" }));
    const note = /from before your coaching started on Jan 28, 2027. Your coach does not see it/;
    await user.click(await day("Thursday, January 28"));
    expect(screen.queryByText(note)).toBeNull();
    await user.click(await day("Wednesday, January 27"));
    expect(await screen.findByText(note)).toBeVisible();
  });
});

describe("the values of a day", () => {
  it("are saved for the day on the button, and only the ones that changed", async () => {
    const server = checkinServer();
    server.days.set("2027-01-30", { ...NO_DAY, weightKg: 80.5, steps: 4000, sleepHours: 7 });
    const view = open(server);
    await user.click(await day(/^Saturday, January 30/));
    expect(await field("Weight (kg)")).toHaveValue("80.5");
    await user.click(await field("Weight (kg)"));
    await user.keyboard("80,25");
    await user.clear(await field("Sleep (h)"));
    await user.click(await save("Saturday, January 30"));
    expect(await screen.findByText("Saved")).toBeVisible();
    expect(sent(view)).toEqual([
      { date: "2027-01-30", values: { weightKg: 80.25, sleepHours: null } },
    ]);
    await waitFor(() => expect(screen.getByLabelText("Weight (kg)")).toHaveValue("80.25"));
    expect(await field("Steps")).toHaveValue("4000");
    expect(await save("Saturday, January 30")).toBeDisabled();
  });

  it("have the target beside them, and the cardio of the week", async () => {
    const server = checkinServer({
      targets: { ...NO_TARGETS, caloriesKcal: 2150, sleepHours: 7.5, cardioMinutesWeek: 150 },
    });
    server.days.set("2027-02-01", { ...NO_DAY, cardioMinutes: 40 });
    open(server);
    expect(await field("Calories (kcal)")).toHaveAccessibleDescription("Target: 2150 kcal");
    expect(await field("Sleep (h)")).toHaveAccessibleDescription("Target: 7.5 h");
    expect(await field("Cardio (min)")).toHaveAccessibleDescription("Week total: 40 min. Target: 150 min");
    expect(await field("Steps")).not.toHaveAccessibleDescription();
  });

  it("stay on the screen when the save fails, and can be saved again", async () => {
    const server = checkinServer();
    const view = open(server);
    await user.type(await field("Protein (g)"), "140");
    server.broken.save = down;
    server.broken.read = down;
    await user.click(await save("Wednesday, February 3"));
    expect(
      await screen.findByText("Can't reach the server. Try again when connected.")
    ).toBeVisible();
    expect(await field("Protein (g)")).toHaveValue("140");
    server.broken = {};
    await user.click(await save("Wednesday, February 3"));
    await day("Wednesday, February 3, logged");
    expect(sent(view)).toHaveLength(2);
    expect(server.days.get("2027-02-03")).toMatchObject({ proteinG: 140 });
  });

  it("stay when the server is busy, and it says so", async () => {
    const server = checkinServer();
    open(server);
    await user.type(await field("Steps"), "9000");
    server.broken.save = () => refuse(503, "WRITE_BUSY");
    await user.click(await save("Wednesday, February 3"));
    expect(
      await screen.findByText("The server is busy, so nothing was changed. Try again.")
    ).toBeVisible();
    expect(await field("Steps")).toHaveValue("9000");
    server.broken = {};
    await user.click(await save("Wednesday, February 3"));
    await day("Wednesday, February 3, logged");
  });

  it("stay when the day has closed, with the days that are open", async () => {
    const server = checkinServer();
    open(server);
    await user.click(await day("Monday, January 25"));
    await user.type(await field("Steps"), "8000");
    // The page stays in view while a new week starts.
    itIs("2027-02-08T09:00");
    server.broken.save = refused("CHECKIN_DAY_NOT_OPEN");
    await user.click(await save("Monday, January 25"));
    expect(await screen.findByText(/You can log Feb 1 – 8, 2027\./)).toBeVisible();
    expect(screen.getByText("This day can't be changed now. Choose one of the open days.")).toBeVisible();
    expect(await field("Steps")).toHaveValue("8000");
    // It can still be found from another day.
    await user.click(await day("Monday, February 8"));
    expect(await field("Steps")).toHaveValue("");
    await user.click(await day("Monday, January 25, not saved"));
    expect(await field("Steps")).toHaveValue("8000");
  });

  it("stay when another day is opened or the page is left, one draft for each day", async () => {
    const view = open(checkinServer());
    await user.type(await field("Steps"), "9000");
    await user.click(await day("Tuesday, February 2"));
    expect(await field("Steps")).toHaveValue("");
    await user.type(await field("Steps"), "7000");
    view.show(<CheckinDrafts><p>another page</p></CheckinDrafts>);
    expect(screen.queryByLabelText("Steps")).toBeNull();
    view.show(page);
    expect(await field("Steps")).toHaveValue("7000");
    await user.click(await day("Wednesday, February 3, not saved"));
    expect(await field("Steps")).toHaveValue("9000");
  });

  it("do not bring someone back who went to another day during the save", async () => {
    const server = checkinServer();
    let answer: (saved: object) => void = () => {};
    const view = open(server, undefined, {
      "checkin.saveDay": () => new Promise((resolve) => { answer = resolve; }),
    });
    await user.type(await field("Steps"), "9000");
    await user.click(await save("Wednesday, February 3"));
    await user.click(await day("Tuesday, February 2"));
    await user.type(await field("Steps"), "7000");
    const reads = sent(view, "checkin.week").length;
    await act(async () => answer({ ok: true }));
    await waitFor(() => expect(sent(view, "checkin.week").length).toBeGreaterThan(reads));
    await day("Wednesday, February 3");
    expect(await save("Tuesday, February 2")).toBeEnabled();
    expect(await field("Steps")).toHaveValue("7000");
  });

  it.each(["another day", "another page"])("keep one that is cleared during its save, also after %s", async (other) => {
    const server = checkinServer();
    const { "checkin.saveDay": store } = server.handlers();
    let finish = () => {};
    const view = open(server, undefined, {
      "checkin.saveDay": (input: never) =>
        new Promise((resolve) => { finish = () => resolve(store(input)); }),
    });
    await user.type(await field("Steps"), "9000");
    await user.click(await save("Wednesday, February 3"));
    if (other === "another day") {
      await user.click(await day("Tuesday, February 2"));
      await user.click(await day("Wednesday, February 3, not saved"));
    } else {
      view.show(<CheckinDrafts><p>another page</p></CheckinDrafts>);
      view.show(page);
    }
    expect(await field("Steps")).toHaveValue("9000");
    expect(await save("Wednesday, February 3")).toBeDisabled();
    await user.clear(await field("Steps"));
    await act(async () => finish());
    await day("Wednesday, February 3, logged, not saved");
    expect(await field("Steps")).toHaveValue("");
    await user.click(await save("Wednesday, February 3"));
    await act(async () => finish());
    await waitFor(() => expect(server.days.get("2027-02-03")).toEqual(NO_DAY));
  });

  it("are never stored on the device, nor kept in the cache", async () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const view = open(checkinServer());
    await user.type(await field("Steps"), "9137");
    await user.click(await save("Wednesday, February 3"));
    await day("Wednesday, February 3, logged");
    expect(setItem).not.toHaveBeenCalled();
    view.show(<CheckinDrafts><p>another page</p></CheckinDrafts>);
    await waitFor(() => {
      expect(view.queryClient.getQueryCache().getAll()).toEqual([]);
      expect(view.queryClient.getMutationCache().getAll()).toEqual([]);
    });
    setItem.mockRestore();
  });

  it("explain a value that is refused and send nothing", async () => {
    const view = open(checkinServer());
    await user.type(await field("Sleep (h)"), "25");
    await user.click(await save("Wednesday, February 3"));
    expect(await screen.findByText("Enter a number from 0 to 24, with at most 1 decimal place.")).toBeVisible();
    expect(sent(view)).toEqual([]);
  });
});

describe("the weekly form", () => {
  const SCORES = {
    "Adherence to the plan": "8",
    Hunger: "4",
    "Sleep quality": "7",
    Energy: "0",
    Stress: "10",
    Drive: "9",
  };
  const fill = async (scores: Partial<typeof SCORES> = SCORES) => {
    for (const [name, score] of Object.entries(scores)) await user.type(await field(name), score);
  };
  const send = () => screen.findByRole("button", { name: "Send weekly check-in" });
  const range = async (text: string) =>
    waitFor(() =>
      expect(
        screen.getByRole("heading", { name: /^Weekly check-in/ }).textContent?.replace(/\s/g, " ")
      ).toBe(`Weekly check-in: ${text}`)
    );

  const NEWER =
    "This check-in was saved again after you started typing. If you save, what you typed replaces what is saved now.";
  const EARLIER =
    "You typed this for an earlier coaching, and it was not sent. Your coach now does not see it. You can copy it from here.";
  /** The card of a weekly form, by the text under its title. */
  const cardWith = async (text: string) =>
    (await screen.findByText(text)).closest<HTMLElement>("[data-slot=card]")!;

  it("is sent whole, for the week that ended the day before the Check-in day", async () => {
    itIs("2027-02-08T09:00");
    const view = open(checkinServer());
    await range("Feb 1 – 7, 2027");
    await fill();
    await user.type(await field("Notes for your coach"), " Boa semana ");
    await user.click(await send());
    expect(await screen.findByText("Saved")).toBeVisible();
    expect(sent(view, "checkin.saveWeek")).toEqual([
      {
        weekStart: "2027-02-01",
        adherence: 8,
        hunger: 4,
        sleepQuality: 7,
        energy: 0,
        stress: 10,
        drive: 9,
        summary: "Boa semana",
        ...FIRST,
      },
    ]);
  });

  it("asks for every score, and says which are missing", async () => {
    itIs("2027-02-08T09:00");
    const view = open(checkinServer());
    await fill({ "Adherence to the plan": "8", Hunger: "11" });
    await user.click(await send());
    expect(await screen.findAllByText("Enter a whole number from 0 to 10.")).toHaveLength(5);
    expect(await field("Hunger")).toHaveFocus();
    expect(await field("Notes for your coach")).toBeValid();
    expect(sent(view, "checkin.saveWeek")).toEqual([]);
  });

  it("sends only what was corrected once it is sent, and keeps the rest", async () => {
    itIs("2027-02-08T09:00");
    const server = checkinServer();
    const answers = { adherence: 8, hunger: 4, sleepQuality: 7, energy: 6, stress: 3, drive: 9, summary: "Boa" };
    server.weeklies.set("2027-02-01", answers);
    const view = open(server);
    expect(await screen.findByText("You sent this one. You can still correct it.")).toBeVisible();
    await user.click(await field("Hunger"));
    await user.keyboard("5");
    await user.click(await screen.findByRole("button", { name: "Save weekly check-in" }));
    await waitFor(() =>
      expect(sent(view, "checkin.saveWeek")).toEqual([
        { ...FIRST, weekStart: "2027-02-01", hunger: 5, updatedAt: expect.any(String) },
      ])
    );
    const read = () => {
      const { checkin } = server.handlers()["checkin.week"]({ date: "2027-02-01", today: "2027-02-08" });
      return checkin!.updatedAt;
    };
    const updatedAt = read();
    await user.clear(await field("Notes for your coach"));
    await user.click(await screen.findByRole("button", { name: "Save weekly check-in" }));
    await waitFor(() =>
      expect(server.weeklies.get("2027-02-01")).toEqual({ ...answers, hunger: 5, summary: null })
    );
    expect(sent(view, "checkin.saveWeek").at(-1)).toEqual({
      ...FIRST,
      weekStart: "2027-02-01",
      summary: null,
      updatedAt,
    });
    // On one device nothing ever says that it was changed elsewhere.
    expect(screen.queryByText(NEWER)).toBeNull();
    expect(screen.queryByText(/^Saved now/)).toBeNull();
  });

  it("is about the earlier week until that one is sent", async () => {
    // Sunday, the last day of the week from 1 February.
    itIs("2027-02-07T20:00");
    open(checkinServer());
    await range("Jan 25 – 31, 2027");
    await fill();
    await user.click(await send());
    await range("Feb 1 – 7, 2027");
    expect(await field("Hunger")).toHaveValue("");
  });

  it("comes first only when a week has just ended and is not sent", async () => {
    const order = () => {
      const day = screen.getByLabelText("Steps");
      const week = screen.getByLabelText("Hunger");
      return day.compareDocumentPosition(week) & Node.DOCUMENT_POSITION_FOLLOWING ? "day" : "week";
    };
    const server = checkinServer();
    server.weeklies.set("2027-01-25", { adherence: 1, hunger: 1, sleepQuality: 1, energy: 1, stress: 1, drive: 1, summary: null });
    for (const [time, first] of [
      ["2027-02-06T09:00", "day"],
      ["2027-02-07T09:00", "week"],
      ["2027-02-08T09:00", "week"],
      ["2027-02-09T09:00", "day"],
    ] as const) {
      itIs(time);
      const view = open(server);
      await field("Steps");
      expect([time, order()]).toEqual([time, first]);
      view.unmount();
    }
    itIs("2027-02-08T09:00");
    server.weeklies.set("2027-02-01", server.weeklies.get("2027-01-25")!);
    open(server);
    await field("Steps");
    expect(order()).toBe("day");
  });

  it("keeps what was typed when it fails, when the page is left and on a new day", async () => {
    itIs("2027-02-08T23:50");
    const server = checkinServer();
    const view = open(server);
    await fill();
    server.broken.save = refused("CHECKIN_WEEK_NOT_OPEN");
    await user.click(await send());
    expect(await screen.findByText("The check-in for this week can't be sent now.")).toBeVisible();
    view.show(<CheckinDrafts><p>another page</p></CheckinDrafts>);
    itIs("2027-02-15T00:10");
    view.show(page);
    // The form of the new week is there too, and empty.
    await waitFor(() => expect(screen.getAllByLabelText("Hunger")).toHaveLength(2));
    const [old, current] = screen.getAllByLabelText("Hunger");
    expect(old).toHaveValue("4");
    expect(current).toHaveValue("");
  });

  it("does not offer to the next coach what was typed for the one before", async () => {
    itIs("2027-02-08T09:00");
    let server = checkinServer({ sharedFrom: "2027-01-04" });
    const view = open(server, undefined, {
      "checkin.week": (input: never) => server.handlers()["checkin.week"](input),
    });
    await user.type(await field("Notes for your coach"), "For the first coach");
    view.show(<CheckinDrafts><p>another page</p></CheckinDrafts>);
    const first = server;
    // The same Coaching weeks, from the same start.
    server = checkinServer({ relationshipId: NEXT_COACH });
    view.show(page);
    const earlier = within(await cardWith(EARLIER));
    const own = within(
      await cardWith("Rate the week from 0, the lowest, to 10, the highest. Your coach sees it.")
    );
    expect(own.getByLabelText("Notes for your coach")).toHaveValue("");
    // It is not lost, and it can only be copied or cleared.
    expect(earlier.getByLabelText("Notes for your coach")).toHaveValue("For the first coach");
    expect(earlier.getByRole("button")).toBeDisabled();
    await user.type(own.getByLabelText("Hunger"), "5");
    expect(earlier.getByLabelText("Hunger")).toHaveValue("");
    view.show(<CheckinDrafts><p>another page</p></CheckinDrafts>);
    server = first;
    view.show(page);
    const other = async () => within(await cardWith(EARLIER)).getByLabelText("Hunger");
    await waitFor(async () => expect(await other()).toHaveValue("5"));
    await user.clear(await other());
    await waitFor(() => expect(screen.queryByText(EARLIER)).toBeNull());
    expect(await field("Notes for your coach")).toHaveValue("For the first coach");
  });

  it("does not send to the next coach what was typed for the one before", async () => {
    itIs("2027-02-08T09:00");
    let server = checkinServer();
    const view = open(server, undefined, {
      "checkin.week": (input: never) => server.handlers()["checkin.week"](input),
      "checkin.saveWeek": (input: never) => server.handlers()["checkin.saveWeek"](input),
    });
    await fill();
    await user.type(await field("Notes for your coach"), "For the first coach");
    // They accept another coach on another device, from the same day on.
    server = checkinServer({ relationshipId: NEXT_COACH });
    await user.click(await send());
    expect(
      await screen.findByText("This coaching no longer exists or has already ended.")
    ).toBeVisible();
    const earlier = within(await cardWith(EARLIER));
    expect(earlier.getByLabelText("Notes for your coach")).toHaveValue("For the first coach");
    expect(earlier.getByLabelText("Hunger")).toHaveValue("4");
    expect(earlier.getByRole("button", { name: "Send weekly check-in" })).toBeDisabled();
    // Pressing Enter sends nothing either.
    await user.type(earlier.getByLabelText("Hunger"), "{Enter}");
    expect(sent(view, "checkin.saveWeek")).toHaveLength(1);
    expect(server.weeklies.size).toBe(0);
    // The form of the coach they have now is empty, and works.
    const own = within(
      await cardWith("Rate the week from 0, the lowest, to 10, the highest. Your coach sees it.")
    );
    expect(own.getByLabelText("Hunger")).toHaveValue("");
    for (const [name, score] of Object.entries(SCORES)) {
      await user.type(own.getByLabelText(name), score);
    }
    await user.click(own.getByRole("button", { name: "Send weekly check-in" }));
    await waitFor(() =>
      expect(server.weeklies.get("2027-02-01")).toMatchObject({ hunger: 4, summary: null })
    );
    expect(earlier.getByLabelText("Notes for your coach")).toHaveValue("For the first coach");
  });

  it("does not replace, on its first send, what another device sent", async () => {
    itIs("2027-02-08T09:00");
    const server = checkinServer();
    const view = open(server);
    await fill();
    await user.type(await field("Notes for your coach"), "Mine");
    const newer = {
      adherence: 1,
      hunger: 1,
      sleepQuality: 1,
      energy: 1,
      stress: 1,
      drive: 9,
      summary: "Newer",
    };
    server.weeklies.set("2027-02-01", newer);
    await user.click(await send());
    expect(
      await screen.findByText(
        "This check-in changed since you opened it, so yours was not sent. Look at what is saved now, then send it again."
      )
    ).toBeVisible();
    expect(server.weeklies.get("2027-02-01")).toEqual(newer);
    // What is stored now, under what they typed.
    expect(await screen.findByText(NEWER)).toBeVisible();
    expect(await field("Hunger")).toHaveValue("4");
    expect(await field("Hunger")).toHaveAccessibleDescription("Saved now: 1");
    expect(await field("Notes for your coach")).toHaveValue("Mine");
    expect(await field("Notes for your coach")).toHaveAccessibleDescription("Saved now: Newer");
    // The same score in both.
    expect(await field("Drive")).not.toHaveAccessibleDescription();
    // They keep the newer note, and send the rest.
    await user.clear(await field("Notes for your coach"));
    expect(await field("Notes for your coach")).toHaveAccessibleDescription("Saved now: Newer");
    await user.type(await field("Notes for your coach"), "Newer");
    await user.click(screen.getByRole("button", { name: "Save weekly check-in" }));
    await waitFor(() =>
      expect(server.weeklies.get("2027-02-01")).toMatchObject({ hunger: 4, stress: 10, summary: "Newer" })
    );
    expect(sent(view, "checkin.saveWeek")).toHaveLength(2);
    await waitFor(() => expect(screen.queryByText(NEWER)).toBeNull());
  });

  it("shows what another device sent before a save, once the page has read it", async () => {
    itIs("2027-02-08T09:00");
    const server = checkinServer();
    open(server);
    await user.type(await field("Hunger"), "4");
    const scores = { adherence: 1, hunger: 1, sleepQuality: 1, energy: 1, stress: 1, drive: 1 };
    server.weeklies.set("2027-02-01", { ...scores, summary: null });
    comeBack();
    expect(await screen.findByText(NEWER)).toBeVisible();
    expect(await field("Hunger")).toHaveValue("4");
    expect(await field("Hunger")).toHaveAccessibleDescription("Saved now: 1");
    // Nobody typed in this one, so it follows.
    expect(await field("Energy")).toHaveValue("1");
    await user.type(await field("Notes for your coach"), "Mine");
    expect(await field("Notes for your coach")).toHaveAccessibleDescription("Saved now: nothing");
    await user.click(screen.getByRole("button", { name: "Save weekly check-in" }));
    await waitFor(() =>
      expect(server.weeklies.get("2027-02-01")).toEqual({ ...scores, hunger: 4, summary: "Mine" })
    );
    await waitFor(() => expect(screen.queryByText(NEWER)).toBeNull());
  });

  it("does not take its own save for another device's", async () => {
    itIs("2027-02-08T09:00");
    const server = checkinServer();
    let finish = () => {};
    const view = open(server, undefined, {
      "checkin.saveWeek": async (input: never) => {
        await new Promise<void>((resolve) => { finish = resolve; });
        return server.handlers()["checkin.saveWeek"](input);
      },
    });
    await fill();
    await user.click(await send());
    // Typed while it is being sent, so it is left over.
    await user.type(await field("Hunger"), "{Backspace}5");
    await act(async () => finish());
    const again = await screen.findByRole("button", { name: "Save weekly check-in" });
    await waitFor(() => expect(again).toBeEnabled());
    expect(await field("Hunger")).toHaveValue("5");
    expect(screen.queryByText(NEWER)).toBeNull();
    await user.click(again);
    await waitFor(() => expect(sent(view, "checkin.saveWeek")).toHaveLength(2));
    await act(async () => finish());
    await waitFor(() => expect(server.weeklies.get("2027-02-01")?.hunger).toBe(5));
  });

  it("says in Portuguese what is stored now, and what was for an earlier coaching", async () => {
    itIs("2027-02-08T09:00");
    let server = checkinServer();
    open(server, { wrapper: Portuguese }, {
      "checkin.week": (input: never) => server.handlers()["checkin.week"](input),
      "checkin.saveWeek": (input: never) => server.handlers()["checkin.saveWeek"](input),
    });
    await user.type(await field("Notas para o teu treinador"), "Minha");
    for (const input of screen.getAllByLabelText(/^(Cumprimento|Fome|Qualidade|Energia|Stress|Motivação)/)) {
      await user.type(input, "4");
    }
    const scores = { adherence: 1, hunger: 1, sleepQuality: 1, energy: 1, stress: 1, drive: 1 };
    server.weeklies.set("2027-02-01", { ...scores, summary: null });
    await user.click(await screen.findByRole("button", { name: "Enviar check-in semanal" }));
    expect(
      await screen.findByText(
        "Este check-in mudou desde que o abriste, por isso o teu não foi enviado. Vê o que está guardado agora e envia-o novamente."
      )
    ).toBeVisible();
    expect(
      await screen.findByText(
        "Este check-in voltou a ser guardado depois de começares a escrever. Se guardares, o que escreveste substitui o que está guardado agora."
      )
    ).toBeVisible();
    expect(screen.getAllByText("Guardado agora: 1")).toHaveLength(6);
    expect(screen.getByText("Guardado agora: nada")).toBeVisible();
    server = checkinServer({ relationshipId: NEXT_COACH });
    comeBack();
    expect(
      await screen.findByText(
        "Escreveste isto para um acompanhamento anterior e não foi enviado. O teu treinador atual não o vê. Podes copiá-lo daqui."
      )
    ).toBeVisible();
  });

  it("stays while the answers of a new day are read, and when they can't be", async () => {
    itIs("2027-02-08T23:50");
    const server = checkinServer();
    let fail = () => {};
    const view = open(server, undefined, {
      "checkin.week": (input: { date: string; today: string }) =>
        input.today === "2027-02-08" || !fail
          ? server.handlers()["checkin.week"](input)
          : new Promise((_, reject) => { fail = () => reject(new Error("down")); }),
    });
    await user.type(await field("Notes for your coach"), "Boa semana");
    itIs("2027-02-09T00:10");
    comeBack();
    await waitFor(() =>
      expect(sent(view, "checkin.week")).toContainEqual({ date: "2027-02-09", today: "2027-02-09" })
    );
    expect(screen.getByLabelText("Notes for your coach")).toHaveValue("Boa semana");
    expect(screen.queryByText("Loading your check-in…")).toBeNull();
    await act(async () => fail());
    expect(await screen.findByText("Could not load your check-in.")).toBeVisible();
    expect(screen.getByLabelText("Notes for your coach")).toHaveValue("Boa semana");
    await user.type(screen.getByLabelText("Notes for your coach"), "!");
    // It is read again, and what was typed is still there.
    fail = undefined as never;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await save("Tuesday, February 9");
    expect(await field("Notes for your coach")).toHaveValue("Boa semana!");
    expect(screen.queryByText("Could not load your check-in.")).toBeNull();
  });

  it("is not there before a week has ended", async () => {
    open(checkinServer({ sharedFrom: "2027-02-02" }));
    await field("Steps");
    expect(screen.queryByLabelText("Hunger")).toBeNull();
  });
});

describe("a week that the coach has reviewed", () => {
  const REVIEWED = "Your coach has reviewed this week. To change it, ask them to open it again.";
  const ANSWERS = { adherence: 8, hunger: 4, sleepQuality: 7, energy: 6, stress: 3, drive: 9, summary: "Boa" };
  /** On Wednesday 3 February. The week from 25 January is the last that ended. */
  const reviewedServer = () => {
    const server = checkinServer();
    server.days.set("2027-01-26", { ...NO_DAY, steps: 8000 });
    server.weeklies.set("2027-01-25", ANSWERS);
    server.reviewed.add("2027-01-25");
    return server;
  };
  /** The card of the weekly check-in, or of the days. */
  const cards = () => ({
    week: screen.getByRole("heading", { name: /^Weekly check-in/ }).closest<HTMLElement>("[data-slot=card]")!,
    day: screen.getByRole("group", { name: "Day" }).closest<HTMLElement>("[data-slot=card]")!,
  });

  it("can be read and not changed, and says why", async () => {
    open(reviewedServer());
    await screen.findByText(REVIEWED);
    const { week } = cards();
    expect(within(week).getByText(REVIEWED)).toBeVisible();
    expect(within(week).getByLabelText("Hunger")).toHaveValue("4");
    expect(within(week).getByLabelText("Hunger")).toHaveAttribute("readonly");
    expect(within(week).getByLabelText("Notes for your coach")).toHaveValue("Boa");
    expect(within(week).getByLabelText("Notes for your coach")).toHaveAttribute("readonly");
    expect(within(week).queryByRole("button")).toBeNull();
    // Today is in the next week, which is open.
    expect(within(cards().day).queryByText(REVIEWED)).toBeNull();
    expect(await field("Steps")).not.toHaveAttribute("readonly");
    await user.click(await day("Tuesday, January 26, logged"));
    expect(within(cards().day).getByText(REVIEWED)).toBeVisible();
    expect(await field("Steps")).toHaveValue("8000");
    expect(await field("Steps")).toHaveAttribute("readonly");
    expect(screen.queryByRole("button", { name: /^Save/ })).toBeNull();
  });

  it("is told apart from no week that has ended", async () => {
    open(checkinServer({ sharedFrom: "2027-02-03" }));
    await field("Steps");
    expect(screen.queryByText(REVIEWED)).toBeNull();
    expect(screen.queryByRole("heading", { name: /^Weekly check-in/ })).toBeNull();
  });

  it("keeps what was typed for a day when it is reviewed before the save", async () => {
    const server = reviewedServer();
    server.reviewed.clear();
    const view = open(server);
    await user.click(await day("Tuesday, January 26, logged"));
    await user.clear(await field("Steps"));
    await user.type(await field("Steps"), "9000");
    server.reviewed.add("2027-01-25");
    await user.click(await save("Tuesday, January 26"));
    await waitFor(() => expect(within(cards().day).getByText(REVIEWED)).toBeVisible());
    expect(await field("Steps")).toHaveValue("9000");
    expect(await save("Tuesday, January 26")).toBeDisabled();
    expect(server.days.get("2027-01-26")?.steps).toBe(8000);
    // The coach opens the week again.
    server.reviewed.clear();
    comeBack();
    await waitFor(async () => expect(await save("Tuesday, January 26")).toBeEnabled());
    expect(within(cards().day).queryByText(REVIEWED)).toBeNull();
    await user.click(await save("Tuesday, January 26"));
    await waitFor(() => expect(server.days.get("2027-01-26")?.steps).toBe(9000));
    expect(sent(view)).toHaveLength(2);
  });

  it("keeps what was typed in the weekly check-in, until it is put back", async () => {
    const server = reviewedServer();
    server.reviewed.clear();
    open(server);
    const note = await field("Notes for your coach");
    await user.type(note, " semana");
    server.reviewed.add("2027-01-25");
    await user.click(await screen.findByRole("button", { name: "Save weekly check-in" }));
    await waitFor(() => expect(within(cards().week).getByText(REVIEWED)).toBeVisible());
    expect(await field("Notes for your coach")).toHaveValue("Boa semana");
    expect(await screen.findByRole("button", { name: "Save weekly check-in" })).toBeDisabled();
    expect(server.weeklies.get("2027-01-25")).toEqual(ANSWERS);
    await user.type(await field("Notes for your coach"), "{Backspace>7/}");
    expect(await field("Notes for your coach")).toHaveValue("Boa");
    expect(await field("Notes for your coach")).toHaveAttribute("readonly");
  });

  it("does not hide the form of a later week that has just ended", async () => {
    // Sunday, the last day of the week from 1 February.
    itIs("2027-02-07T20:00");
    open(reviewedServer());
    const heading = await screen.findByRole("heading", { name: /^Weekly check-in/ });
    expect(heading.textContent?.replace(/\s/g, " ")).toBe("Weekly check-in: Feb 1 – 7, 2027");
    expect(await field("Hunger")).not.toHaveAttribute("readonly");
  });

  it("says so in Portuguese", async () => {
    renderWithApi(<Portuguese>{page}</Portuguese>, reviewedServer().handlers());
    expect(
      await screen.findByText("O teu treinador já reviu esta semana. Para a alterares, pede-lhe que a reabra.")
    ).toBeVisible();
  });
});

describe("the numbers under the forms", () => {
  const title = async (range: string) =>
    waitFor(() =>
      expect(
        screen.getByRole("heading", { name: /^Week of/ }).textContent?.replace(/\s/g, " ")
      ).toBe(`Week of ${range}`)
    );

  it("are those of the week of the chosen day, and follow a save", async () => {
    const server = checkinServer({ targets: { ...NO_TARGETS, steps: 9000 } });
    server.days.set("2027-01-28", { ...NO_DAY, steps: 5000 });
    server.days.set("2027-02-01", { ...NO_DAY, steps: 8000 });
    open(server);
    await title("Feb 1 – 7, 2027");
    expect(screen.getByText("8000")).toBeVisible();
    await user.type(await field("Steps"), "6000");
    await user.click(await save("Wednesday, February 3"));
    expect(await screen.findByText("7000")).toBeVisible();
    expect(screen.getByText("2 days. Target: 9000")).toBeVisible();
    // This week can still change. The last one can't.
    expect(screen.queryByText(/^(Met|Not met)$/)).toBeNull();
    await user.click(await day("Sunday, January 31"));
    await title("Jan 25 – 31, 2027");
    expect(screen.getByText("Not met")).toBeVisible();
  });

  it("say which days they leave out", async () => {
    open(checkinServer({ sharedFrom: "2027-02-02" }));
    expect(await screen.findByText(/count only the days from Feb 2, 2027/)).toBeVisible();
  });
});

describe("the check-in page", () => {
  it("says so to a person without a coach", async () => {
    open(checkinServer(), undefined, {
      "checkin.week": () => refuse(404, "RELATIONSHIP_NOT_FOUND"),
    });
    expect(await screen.findByText(/You have no coach right now/)).toBeVisible();
    expect(screen.queryByLabelText("Steps")).toBeNull();
  });

  describe("when the coaching ends while someone types", () => {
    const ended =
      "You have no coach right now, so your check-in is closed. You can log today's weight on Progress. What you typed here and did not save stays until you leave this page, so you can copy it.";

    it("saves today, and keeps only what was not sent", async () => {
      itIs("2027-02-08T09:00");
      const server = checkinServer();
      open(server);
      await user.type(await field("Notes for your coach"), "Boa semana");
      await user.type(await field("Weight (kg)"), "72,9");
      // The server still takes today, as the client's own day, and refuses the week.
      server.broken.read = () => refuse(404, "RELATIONSHIP_NOT_FOUND");
      await user.click(await save("Monday, February 8"));
      expect(await screen.findByText(ended)).toBeVisible();
      expect(screen.getByText("Saved")).toBeVisible();
      expect(server.days.get("2027-02-08")).toMatchObject({ weightKg: 72.9 });
      // It shows what was stored, and nothing says that it is unsaved.
      expect(await day("Monday, February 8, logged")).toBeVisible();
      expect(await field("Weight (kg)")).toHaveValue("72.9");
      expect(await save("Monday, February 8")).toBeDisabled();
      expect(await field("Notes for your coach")).toHaveValue("Boa semana");
      expect(await screen.findByRole("button", { name: "Send weekly check-in" })).toBeDisabled();
      // Also when it is another day by now.
      itIs("2027-02-09T00:10");
      comeBack();
      await act(async () => {});
      expect(await field("Weight (kg)")).toHaveValue("72.9");
      expect(screen.getByText(ended)).toBeVisible();
      await user.clear(await field("Notes for your coach"));
      expect(await screen.findByText(/so there is no check-in to fill in/)).toBeVisible();
      expect(screen.queryByLabelText("Steps")).toBeNull();
    });

    it("has nothing left to keep once everything was saved", async () => {
      const server = checkinServer();
      open(server);
      await user.type(await field("Steps"), "9000");
      server.broken.read = () => refuse(404, "RELATIONSHIP_NOT_FOUND");
      await user.click(await save("Wednesday, February 3"));
      expect(await screen.findByText(/so there is no check-in to fill in/)).toBeVisible();
      expect(screen.getByText("Saved")).toBeVisible();
      expect(server.days.get("2027-02-03")).toMatchObject({ steps: 9000 });
      expect(screen.queryByLabelText("Steps")).toBeNull();
    });

    it("keeps what the server refused", async () => {
      const server = checkinServer();
      open(server);
      await user.click(await day("Monday, February 1"));
      await user.type(await field("Steps"), "9000");
      server.broken.save = refused("CHECKIN_DAY_NOT_OPEN");
      server.broken.read = () => refuse(404, "RELATIONSHIP_NOT_FOUND");
      await user.click(await save("Monday, February 1"));
      expect(await screen.findByText(ended)).toBeVisible();
      expect(await field("Steps")).toHaveValue("9000");
      expect(await day("Monday, February 1, not saved")).toBeVisible();
      expect(await save("Monday, February 1")).toBeDisabled();
    });

    it("says so in Portuguese", async () => {
      const server = checkinServer();
      open(server, { wrapper: Portuguese });
      await user.type(await field("Peso (kg)"), "72,9");
      server.broken.save = refused("CHECKIN_DAY_NOT_OPEN");
      server.broken.read = () => refuse(404, "RELATIONSHIP_NOT_FOUND");
      await user.click(screen.getByRole("button", { name: "Guardar quarta-feira, 3 de fevereiro" }));
      expect(
        await screen.findByText(
          "Neste momento não tens treinador, por isso o teu check-in está fechado. Podes registar o peso de hoje em Progresso. O que escreveste aqui e não guardaste fica até saíres desta página, para o poderes copiar."
        )
      ).toBeVisible();
    });
  });

  it("asks to sign in", () => {
    auth.session = { status: "unauthenticated", reason: "signed-out", data: null };
    open(checkinServer());
    expect(screen.getByText("Sign in to log your check-in.")).toBeVisible();
  });

  it("offers to try again when it could not be read", async () => {
    const server = checkinServer();
    server.broken.read = down;
    open(server);
    expect(await screen.findByText("Could not load your check-in.")).toBeVisible();
    server.broken = {};
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await field("Steps")).toBeVisible();
  });

  it("is in Portuguese", async () => {
    open(checkinServer(), { wrapper: Portuguese });
    expect(await field("Peso (kg)")).toBeVisible();
    expect(
      await screen.findByRole("button", { name: "Guardar quarta-feira, 3 de fevereiro" })
    ).toBeVisible();
  });

  it("takes every word from the messages", async () => {
    open(checkinServer({ sharedFrom: "2027-02-01", targets: { ...NO_TARGETS, steps: 9000 } }), {
      wrapper: Marked,
    });
    await screen.findAllByRole("textbox");
    expect(untranslatedText(["Wednesday, February 3", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"])).toEqual([]);
  });
});
