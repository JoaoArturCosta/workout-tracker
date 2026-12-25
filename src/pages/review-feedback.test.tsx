import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { getQueryKey } from "@trpc/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FeedbackDrafts } from "@/components/reviews/feedback-drafts";
import { toast } from "@/components/ui/toast";
import { markAppReplaced, mustReload } from "@/lib/app-update";
import { api } from "@/lib/trpc";
import { refuse, renderWithApi, type Handlers } from "@/test/api";
import { down, NO_DAY, refused } from "@/test/checkins";
import { Marked, Portuguese, untranslatedText } from "@/test/locale";
import { reviewedClient, reviewHandlers, type ReviewedClient } from "@/test/reviews";
import ReviewPage from "./review";

const auth = vi.hoisted(() => ({ session: {} as object }));
vi.mock("@/lib/session-client", () => ({
  signIn: vi.fn(async () => true),
  useSession: () => auth.session,
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    to,
    params = {},
  }: {
    children: React.ReactNode;
    to: string;
    params?: Record<string, string>;
  }) => <a href={to.replace(/\$(\w+)/g, (_, name: string) => params[name])}>{children}</a>,
}));

const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
beforeEach(() => {
  toast.dismiss();
  vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date("2027-02-03T09:00:00") });
  auth.session = { status: "authenticated", data: { user: { id: "me" } } };
});
afterEach(() => vi.useRealTimers());
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

/** The last week that ended, on Wednesday 3 February. */
const WEEK = "2027-01-25";
const EARLIER = "2027-01-18";
const INES = { clientId: "c-ines", weekStart: WEEK };

/** Two clients who both logged in the last weeks. */
const clients = () => {
  const make = (name: string) => {
    const client = reviewedClient({ name });
    for (const date of ["2027-01-19", "2027-01-25", "2027-01-26"]) {
      client.days.set(date, { ...NO_DAY, weightKg: 80, steps: 8000 });
    }
    return client;
  };
  return { "c-ines": make("Ines Fictícia"), "c-rui": make("Rui Inventado") };
};
const page = (week = INES) => <FeedbackDrafts><ReviewPage {...week} /></FeedbackDrafts>;
const open = (
  all: Record<string, ReviewedClient> = clients(),
  {
    week = INES,
    handlers = {},
    ...options
  }: { week?: typeof INES; handlers?: Handlers } & Parameters<typeof renderWithApi>[2] = {}
) => {
  const view = renderWithApi(page(week), { ...reviewHandlers(all), ...handlers }, options);
  return {
    ...view,
    sent: (name: string) =>
      view.request.mock.calls
        .filter(([path]) => path === `coach.reviews.${name}`)
        .map(([, input]) => input),
  };
};
/** An answer that comes when the test says so. */
const later = (answer: (input: never) => unknown) => {
  const waiting: (() => void)[] = [];
  return {
    handler: (input: never) =>
      new Promise((resolve, reject) => {
        waiting.push(() => {
          try {
            resolve(answer(input));
          } catch (error) {
            reject(error);
          }
        });
      }),
    waiting,
    finish: () => act(async () => waiting.shift()?.()),
  };
};
const box = () => screen.findByRole("textbox", { name: "Feedback" });
const markButton = () => screen.findByRole("button", { name: "Mark as reviewed" });
const SAVED = "Draft saved. Your client cannot see it.";
const NOTICE = "Your feedback for Ines Fictícia on the week of Jan 25, 2027 is not saved.";
const notice = () => screen.queryByText(NOTICE);
/** Whether the browser would ask before it closes the tab. */
const asksToClose = () => {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};

describe("the feedback box", () => {
  it("saves a draft two seconds after the typing stops, and says so", async () => {
    const all = clients();
    const { sent } = open(all);
    await user.type(await box(), "Boa");
    await pass(1500);
    await user.type(await box(), " semana");
    await pass(1500);
    expect(sent("saveDraft")).toEqual([]);
    await pass(600);
    expect(sent("saveDraft")).toEqual([{ ...INES, was: "", text: "Boa semana" }]);
    expect(await screen.findByText(SAVED)).toBeVisible();
    expect(screen.getAllByText("Draft").length).toBeGreaterThan(0);
    // The next one starts from what is stored now.
    await user.type(await box(), "!");
    await pass(2100);
    expect(sent("saveDraft")).toHaveLength(2);
    expect(sent("saveDraft")[1]).toEqual({ ...INES, was: "Boa semana", text: "Boa semana!" });
    expect(all["c-ines"].reviewWeek(WEEK).review).toMatchObject({ state: "draft", published: null });
  });

  it("says what happens to the text, also in the bar of a phone", async () => {
    const all = clients();
    let fails = false;
    const save = later((input: never) =>
      fails ? down() : reviewHandlers(all)["coach.reviews.saveDraft"](input)
    );
    open(all, { handlers: { "coach.reviews.saveDraft": save.handler } });
    const bar = (await screen.findByRole("button", { name: "Write feedback" })).parentElement!;
    const aside = screen.getByRole("complementary", { name: "Feedback" });
    expect(bar).toHaveTextContent("Not reviewed");
    expect(aside).not.toHaveTextContent(/saved|Saving/);

    await user.type(await box(), "Boa");
    for (const wait of [0, 2100]) {
      await pass(wait);
      expect(bar).toHaveTextContent("Saving…");
      expect(aside).toHaveTextContent("Saving…");
      expect(aside).not.toHaveTextContent("Draft saved");
    }
    await save.finish();
    await waitFor(() => expect(bar).toHaveTextContent("Draft saved"));
    expect(aside).toHaveTextContent(SAVED);

    fails = true;
    await user.type(await box(), "!");
    await pass(2100);
    await save.finish();
    await waitFor(() => expect(bar).toHaveTextContent("Not saved"));
    expect(aside).not.toHaveTextContent("Draft saved");
  });

  it("saves at once when it is left", async () => {
    const { sent } = open();
    await user.type(await box(), "Boa");
    await user.tab();
    await waitFor(() => expect(sent("saveDraft")).toHaveLength(1));
    // There is nothing left to save.
    await pass(5000);
    expect(sent("saveDraft")).toHaveLength(1);
  });

  it("keeps the space at the end of a draft that was saved while someone thinks", async () => {
    const { sent } = open();
    await user.type(await box(), "Boa ");
    await pass(2100);
    expect(sent("saveDraft")).toEqual([{ ...INES, was: "", text: "Boa" }]);
    await screen.findByText(SAVED);
    await user.type(await box(), "semana");
    expect(await box()).toHaveValue("Boa semana");
  });

  const RUI = { clientId: "c-rui", weekStart: WEEK };
  describe.each([
    ["another week", { clientId: "c-ines", weekStart: EARLIER }],
    ["another client", RUI],
  ])("when the coach goes to %s", (_, next) => {
    it("saves what was about to be saved where it was typed", async () => {
      const all = clients();
      const view = open(all);
      await user.type(await box(), "Para a Ines");
      view.show(page(next));
      await waitFor(async () => expect(await box()).toHaveValue(""));
      expect(view.sent("saveDraft")).toEqual([]);
      await pass(2100);
      expect(view.sent("saveDraft")).toEqual([{ ...INES, was: "", text: "Para a Ines" }]);
      expect(await box()).toHaveValue("");
      expect(all["c-ines"].reviewWeek(WEEK).review.text).toBe("Para a Ines");
      expect(all[next.clientId as keyof typeof all].reviewWeek(next.weekStart).review.text).toBe("");
      // And what is typed here goes here, although the other box was the last one saved.
      await user.type(await box(), "Outra");
      await pass(2100);
      expect(view.sent("saveDraft")[1]).toEqual({ ...next, was: "", text: "Outra" });
      view.show(page());
      await waitFor(async () => expect(await box()).toHaveValue("Para a Ines"));
    });

    it("does not mix them up while a save is on its way", async () => {
      const all = clients();
      const save = later(reviewHandlers(all)["coach.reviews.saveDraft"]);
      const view = open(all, { handlers: { "coach.reviews.saveDraft": save.handler } });
      await user.type(await box(), "Para a Ines");
      await pass(2100);
      expect(save.waiting).toHaveLength(1);
      view.show(page(next));
      await waitFor(async () => expect(await box()).toHaveValue(""));
      await user.type(await box(), "Outra");
      await save.finish();
      expect(await box()).toHaveValue("Outra");
      await pass(2100);
      await save.finish();
      expect(view.sent("saveDraft")).toEqual([
        { ...INES, was: "", text: "Para a Ines" },
        { ...next, was: "", text: "Outra" },
      ]);
      expect(all["c-ines"].reviewWeek(WEEK).review.text).toBe("Para a Ines");
      expect(all[next.clientId as keyof typeof all].reviewWeek(next.weekStart).review.text).toBe("Outra");
    });
  });

  it("shows the draft to someone who comes back before it is saved", async () => {
    const all = clients();
    const save = later(reviewHandlers(all)["coach.reviews.saveDraft"]);
    const view = open(all, { handlers: { "coach.reviews.saveDraft": save.handler } });
    await user.type(await box(), "Boa");
    await pass(2100);
    view.show(<FeedbackDrafts><p>another page</p></FeedbackDrafts>);
    view.show(page());
    expect(await box()).toHaveValue("Boa");
    await save.finish();
    expect(await box()).toHaveValue("Boa");
    await screen.findByText(SAVED);
  });

  it("sends one save at a time, and marks only after it", async () => {
    const all = clients();
    const save = later(reviewHandlers(all)["coach.reviews.saveDraft"]);
    const view = open(all, { handlers: { "coach.reviews.saveDraft": save.handler } });
    await user.type(await box(), "Boa");
    await pass(2100);
    await user.type(await box(), " semana");
    await user.click(await markButton());
    await pass(2100);
    expect(view.sent("saveDraft")).toHaveLength(1);
    expect(view.sent("mark")).toEqual([]);
    expect(await markButton()).toBeDisabled();
    await save.finish();
    while (save.waiting.length > 0) await save.finish();
    await waitFor(() => expect(view.sent("mark")).toHaveLength(1));
    await screen.findByRole("button", { name: "Open the week again" });
    expect(all["c-ines"].reviewWeek(WEEK).review).toMatchObject({
      state: "reviewed", published: "Boa semana", text: "Boa semana",
    });
    expect(screen.queryByText(/on another device/)).toBeNull();
  });

  it("does not take the coach's own draft for another one when an answer was lost", async () => {
    const all = clients();
    const store = reviewHandlers(all)["coach.reviews.saveDraft"];
    let lost = 2;
    const view = open(all, {
      handlers: {
        "coach.reviews.saveDraft": (input: never) => {
          const answer = lost === 1 ? null : store(input);
          if (lost-- > 0) return down();
          return answer;
        },
      },
    });
    // The first is stored and its answer is lost. The second never arrives.
    await user.type(await box(), "A");
    await pass(2100);
    await user.type(await box(), "B");
    await pass(2100);
    expect(await screen.findByText("Not saved.")).toBeVisible();
    await user.type(await box(), "C");
    await pass(2100);
    await screen.findByText(SAVED);
    expect(await box()).toHaveValue("ABC");
    expect(all["c-ines"].reviewWeek(WEEK).review.text).toBe("ABC");
    expect(screen.queryByText(/on another device/)).toBeNull();
    expect(view.sent("saveDraft").at(-1)).toEqual({ ...INES, was: "A", text: "ABC" });
  });

  it("clears a draft that was stored although its answer was lost", async () => {
    const all = clients();
    const store = reviewHandlers(all)["coach.reviews.saveDraft"];
    let lost = true;
    open(all, {
      handlers: {
        "coach.reviews.saveDraft": (input: never) => {
          const answer = store(input);
          if (lost) return (lost = false), down();
          return answer;
        },
      },
    });
    await user.type(await box(), "A");
    await pass(2100);
    // The page has read what was stored.
    await screen.findByText(SAVED);
    await user.clear(await box());
    await pass(2100);
    await waitFor(() => expect(all["c-ines"].reviewWeek(WEEK).review.text).toBe(""));
    await waitFor(() => expect(screen.queryByText("Not saved.")).toBeNull());
  });

  it("says that a draft is not saved, keeps it, and can try again", async () => {
    const all = clients();
    let fails = true;
    const { "coach.reviews.saveDraft": store } = reviewHandlers(all);
    const view = open(all, {
      handlers: {
        "coach.reviews.saveDraft": (input: never) =>
          fails ? refuse(503, "WRITE_BUSY") : store(input),
      },
    });
    await user.type(await box(), "Boa");
    await pass(2100);
    expect(await screen.findByText("Not saved.")).toBeVisible();
    view.show(<FeedbackDrafts><p>another page</p></FeedbackDrafts>);
    view.show(page());
    expect(await box()).toHaveValue("Boa");
    expect(await screen.findByText("Not saved.")).toBeVisible();
    fails = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(SAVED)).toBeVisible();
    expect(all["c-ines"].reviewWeek(WEEK).review.text).toBe("Boa");
  });

  it("keeps a text that is too long, and sends none of it", async () => {
    const { sent } = open();
    await user.click(await box());
    await user.paste("a".repeat(5001));
    await user.tab();
    await pass(2100);
    expect(await screen.findByText("Write at most 5000 characters.")).toBeVisible();
    expect(await box()).toBeInvalid();
    expect(await markButton()).toBeDisabled();
    expect(sent("saveDraft")).toEqual([]);
    expect(await box()).toHaveValue("a".repeat(5001));
  });

  it("follows what is stored until someone types, and never replaces what they typed", async () => {
    const all = clients();
    const { queryClient } = open(all);
    await box();
    all["c-ines"].saveDraft({ ...INES, was: "", text: "No telemóvel" });
    await act(() => queryClient.refetchQueries());
    await waitFor(async () => expect(await box()).toHaveValue("No telemóvel"));
    await user.type(await box(), "!");
    all["c-ines"].saveDraft({ ...INES, was: "No telemóvel", text: "Outra vez" });
    await act(() => queryClient.refetchQueries());
    expect(await box()).toHaveValue("No telemóvel!");
  });

  it("is never stored on the device, nor kept in the cache", async () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const view = open();
    await user.type(await box(), "Segredo");
    await pass(2100);
    await screen.findByText(SAVED);
    await user.click(await markButton());
    await screen.findByRole("button", { name: "Open the week again" });
    expect(JSON.stringify(setItem.mock.calls)).not.toContain("Segredo");
    view.show(<FeedbackDrafts><p>another page</p></FeedbackDrafts>);
    await waitFor(() => {
      const kept = [
        ...view.queryClient.getQueryCache().getAll(),
        ...view.queryClient.getMutationCache().getAll(),
      ].map(({ state }) => state);
      expect(JSON.stringify(kept)).not.toContain("Segredo");
    });
    setItem.mockRestore();
  });

  it("stops a new version from loading until the draft is saved", async () => {
    markAppReplaced();
    open();
    await box();
    expect(mustReload()).toBe(true);
    await user.type(await box(), "Boa");
    expect(mustReload()).toBe(false);
    await pass(2100);
    await screen.findByText(SAVED);
    expect(mustReload()).toBe(true);
  });

  it("sends nothing any more after another account took over", async () => {
    const view = open();
    await user.type(await box(), "Boa");
    view.show(<p>another account</p>);
    await pass(5000);
    expect(view.sent("saveDraft")).toEqual([]);
  });

  it("still shows what was not saved when the coaching has ended", async () => {
    const all = clients();
    let ended = false;
    const gone = (path: keyof ReturnType<typeof reviewHandlers>) => (input: never) =>
      ended ? refuse(404, "CLIENT_NOT_FOUND") : reviewHandlers(all)[path](input);
    open(all, {
      handlers: {
        "coach.clients.get": gone("coach.clients.get"),
        "coach.reviews.week": gone("coach.reviews.week"),
        "coach.reviews.saveDraft": gone("coach.reviews.saveDraft"),
      },
    });
    await user.type(await box(), "Boa semana");
    ended = true;
    await pass(2100);
    await waitFor(() => expect(screen.queryByRole("table")).toBeNull());
    expect(screen.getByRole("textbox")).toHaveValue("Boa semana");
    expect(screen.getByRole("textbox")).toHaveAttribute("readonly");
    expect(screen.getByText("You wrote this and it was not saved. You can copy it.")).toBeVisible();
  });
});

describe("a session that ended", () => {
  const signedOut = () => void (auth.session = { status: "unauthenticated", data: null });

  it("leaves what was not saved to copy, under the way to sign in", async () => {
    const view = open(clients(), {
      handlers: { "coach.reviews.saveDraft": () => refuse(401, "UNAUTHORIZED") },
    });
    await user.type(await box(), "Boa semana");
    await pass(2100);
    await screen.findByText("Not saved.");
    signedOut();
    view.show(page());
    expect(await screen.findByText("Sign in to see this week.")).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Feedback" })).toHaveValue("Boa semana");
    expect(screen.getByRole("textbox", { name: "Feedback" })).toHaveAttribute("readonly");
    expect(screen.getByText("You wrote this and it was not saved. You can copy it.")).toBeVisible();
    // Nothing else of the client.
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("shows no box when all was saved", async () => {
    const view = open();
    await user.type(await box(), "Boa semana");
    await pass(2100);
    await screen.findByText(SAVED);
    signedOut();
    view.show(page());
    expect(await screen.findByText("Sign in to see this week.")).toBeVisible();
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});

describe("what is left after the coaching ended", () => {
  /** Types in the week that holds `date`, and then has no access any more. */
  const lost = async (date = WEEK) => {
    const all = clients();
    let ended = false;
    const gone = (path: keyof ReturnType<typeof reviewHandlers>) => (input: never) =>
      ended ? refuse(404, "CLIENT_NOT_FOUND") : reviewHandlers(all)[path](input);
    const view = open(all, {
      week: { ...INES, weekStart: date },
      handlers: {
        "coach.clients.get": gone("coach.clients.get"),
        "coach.reviews.week": gone("coach.reviews.week"),
        "coach.reviews.saveDraft": gone("coach.reviews.saveDraft"),
      },
    });
    await user.type(await box(), "Boa semana");
    ended = true;
    await pass(2100);
    await waitFor(() => expect(screen.queryByRole("table")).toBeNull());
    return view;
  };

  it("is there too when the address names a day inside the week", async () => {
    await lost("2027-01-28");
    expect(screen.getByRole("textbox")).toHaveValue("Boa semana");
    expect(screen.getByRole("textbox")).toHaveAttribute("readonly");
  });

  it("is not shown at another week", async () => {
    const view = await lost();
    for (const weekStart of [EARLIER, "2027-02-01", "soon"]) {
      view.show(page({ ...INES, weekStart }));
      await screen.findAllByText(/^This person is not your client/);
      expect(screen.queryByRole("textbox")).toBeNull();
    }
  });

  it("can be discarded, and then nothing holds the tab", async () => {
    const { sent } = await lost();
    expect(notice()).toBeVisible();
    expect(asksToClose()).toBe(true);
    await user.click(screen.getByRole("button", { name: "Discard" }));
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByText(/^You wrote this/)).toBeNull();
    await waitFor(() => expect(notice()).toBeNull());
    expect(asksToClose()).toBe(false);
    await pass(60_000);
    expect(sent("saveDraft")).toHaveLength(1);
  });

  it("stays discarded when a save that was on its way fails after that", async () => {
    const save = later(() => down());
    const view = open(clients(), { handlers: { "coach.reviews.saveDraft": save.handler } });
    await user.type(await box(), "Boa semana");
    await pass(2100);
    auth.session = { status: "unauthenticated", data: null };
    view.show(page());
    await user.click(await screen.findByRole("button", { name: "Discard" }));
    await save.finish();
    await pass(60_000);
    expect(notice()).toBeNull();
    expect(asksToClose()).toBe(false);
    expect(view.sent("saveDraft")).toHaveLength(1);
  });
});

describe("feedback that was not saved", () => {
  const RUI = { clientId: "c-rui", weekStart: WEEK };
  const elsewhere = <FeedbackDrafts><p>another page</p></FeedbackDrafts>;
  /** Types for Ines while nothing that is about her arrives. `arrives` ends that. */
  const notSaved = async (all = clients(), fail: () => never = down) => {
    let isDown = true;
    const store = reviewHandlers(all)["coach.reviews.saveDraft"];
    const view = open(all, {
      handlers: {
        "coach.reviews.saveDraft": (input: typeof INES & { was: string; text: string }) =>
          isDown && input.clientId === INES.clientId ? fail() : store(input),
      },
    });
    await user.type(await box(), "Boa semana");
    await pass(2100);
    await screen.findByText("Not saved.");
    return { ...view, arrives: () => void (isDown = false) };
  };
  const text = (all: ReturnType<typeof clients>) => all["c-ines"].reviewWeek(WEEK).review.text;

  it.each([
    ["the connection returns", () => window.dispatchEvent(new Event("online"))],
    ["the coach comes back to the window", () => window.dispatchEvent(new Event("focus"))],
    ["the coach comes back to the tab", () => document.dispatchEvent(new Event("visibilitychange"))],
  ])("is sent again when %s, also from another page", async (_, happens) => {
    const all = clients();
    const view = await notSaved(all);
    view.show(elsewhere);
    view.arrives();
    await pass(1000);
    expect(view.sent("saveDraft")).toHaveLength(1);
    act(() => void happens());
    await pass(100);
    expect(text(all)).toBe("Boa semana");
    await waitFor(() => expect(notice()).toBeNull());
    // Nothing is left to send.
    act(() => void happens());
    await pass(120_000);
    expect(view.sent("saveDraft")).toHaveLength(2);
  });

  it("is sent again by itself, for as long as it fails", async () => {
    const all = clients();
    const view = await notSaved(all);
    view.show(elsewhere);
    await pass(95_000);
    const tries = view.sent("saveDraft").length;
    expect(tries).toBeGreaterThan(2);
    // Slowly.
    expect(tries).toBeLessThan(6);
    view.arrives();
    await pass(35_000);
    expect(text(all)).toBe("Boa semana");
    await waitFor(() => expect(notice()).toBeNull());
  });

  it("is sent once when the window and the connection come back together", async () => {
    const all = clients();
    const { sent } = await notSaved(all);
    act(() => {
      window.dispatchEvent(new Event("online"));
      window.dispatchEvent(new Event("focus"));
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await pass(100);
    expect(sent("saveDraft")).toHaveLength(2);
  });

  it("is asked about before the tab closes, until it is saved", async () => {
    const view = open();
    await box();
    expect(asksToClose()).toBe(false);
    await user.type(await box(), "Boa");
    expect(asksToClose()).toBe(true);
    await pass(2100);
    await screen.findByText(SAVED);
    expect(asksToClose()).toBe(false);
    view.unmount();

    const failed = await notSaved();
    failed.show(elsewhere);
    expect(asksToClose()).toBe(true);
    failed.arrives();
    act(() => void window.dispatchEvent(new Event("online")));
    await pass(100);
    expect(asksToClose()).toBe(false);
  });

  it("is named on every page, with a link to its week, until it is saved", async () => {
    const all = clients();
    const view = await notSaved(all);
    view.show(page(RUI));
    await waitFor(async () => expect(await box()).toHaveValue(""));
    // A save for someone else says nothing about this one.
    await user.type(await box(), "Para o Rui");
    await pass(2100);
    await screen.findByText(SAVED);
    await pass(600_000);
    expect(notice()).toBeVisible();
    expect(screen.getAllByText(NOTICE)).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Open the week" })).toHaveAttribute(
      "href",
      `/coach/clients/c-ines/weeks/${WEEK}`
    );
    view.show(page());
    expect(await box()).toHaveValue("Boa semana");
    view.arrives();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(notice()).toBeNull());
    expect(text(all)).toBe("Boa semana");
    expect(all["c-rui"].reviewWeek(WEEK).review.text).toBe("Para o Rui");
  });

  it("has a notice for each client", async () => {
    const all = clients();
    const view = open(all, { handlers: { "coach.reviews.saveDraft": down } });
    await user.type(await box(), "Boa");
    view.show(page(RUI));
    await waitFor(async () => expect(await box()).toHaveValue(""));
    await user.type(await box(), "Boa");
    await pass(2100);
    await waitFor(() => expect(screen.getAllByRole("link", { name: "Open the week" })).toHaveLength(2));
  });

  it("is named again after the notice was closed, if it fails once more", async () => {
    await notSaved();
    await user.click(screen.getByRole("button", { name: "Close toast" }));
    await waitFor(() => expect(notice()).toBeNull());
    await pass(35_000);
    await waitFor(() => expect(notice()).toBeVisible());
  });

  it("has no notice once the coach took the text back", async () => {
    await notSaved(clients(), () => refuse(503, "WRITE_BUSY"));
    expect(notice()).toBeVisible();
    await user.clear(await box());
    await waitFor(() => expect(notice()).toBeNull());
    expect(asksToClose()).toBe(false);
  });

  it("has no notice for the next account", async () => {
    const view = await notSaved();
    view.show(<p>another account</p>);
    await waitFor(() => expect(notice()).toBeNull());
    expect(asksToClose()).toBe(false);
  });

  it("needs no choice when it was stored and only the answer was lost", async () => {
    const all = clients();
    const store = reviewHandlers(all)["coach.reviews.saveDraft"];
    let lost = true;
    open(all, {
      handlers: {
        "coach.reviews.saveDraft": (input: never) => {
          const answer = store(input);
          if (lost) return (lost = false), down();
          return answer;
        },
      },
    });
    await user.type(await box(), "Boa");
    await pass(2100);
    await screen.findByText(SAVED);
    act(() => void window.dispatchEvent(new Event("online")));
    await pass(100);
    await waitFor(() => expect(notice()).toBeNull());
    expect(asksToClose()).toBe(false);
    expect(screen.queryByText(/on another device/)).toBeNull();
    expect(text(all)).toBe("Boa");
  });

  it("is not named to the next account when the failure comes after it signed in", async () => {
    const save = later(() => down());
    const view = open(clients(), { handlers: { "coach.reviews.saveDraft": save.handler } });
    await user.type(await box(), "Boa");
    await pass(2100);
    view.show(<p>another account</p>);
    await save.finish();
    await pass(100);
    expect(notice()).toBeNull();
  });

  it("never replaces what another device stored in the meantime", async () => {
    const all = clients();
    const store = reviewHandlers(all)["coach.reviews.saveDraft"];
    let isDown = true;
    const view = open(all, {
      handlers: {
        // The first one is stored, and its answer is lost.
        "coach.reviews.saveDraft": (input: never) => {
          const answer = store(input);
          return isDown ? down() : answer;
        },
      },
    });
    await user.type(await box(), "Daqui");
    view.show(elsewhere);
    await pass(2100);
    all["c-ines"].saveDraft({ ...INES, was: "Daqui", text: "Do telemóvel" });
    isDown = false;
    // Sent on top of what this page stored, and not of the text of the other device.
    act(() => void window.dispatchEvent(new Event("online")));
    await pass(100);
    expect(view.sent("saveDraft").at(-1)).toEqual({ ...INES, was: "", text: "Daqui" });
    expect(text(all)).toBe("Do telemóvel");
    // The coach chooses, so nothing more is sent.
    const saves = view.sent("saveDraft").length;
    act(() => void window.dispatchEvent(new Event("online")));
    await pass(120_000);
    expect(view.sent("saveDraft")).toHaveLength(saves);
    expect(notice()).toBeVisible();
    view.show(page());
    expect(await screen.findByRole("group", { name: /another device/ })).toHaveTextContent("Do telemóvel");
    expect(await box()).toHaveValue("Daqui");
    await user.click(screen.getByRole("button", { name: "Use that one" }));
    await waitFor(() => expect(notice()).toBeNull());
  });

  it("is sent one at a time, also when the coach types on", async () => {
    const all = clients();
    let fails = true;
    const save = later((input: never) =>
      fails ? down() : reviewHandlers(all)["coach.reviews.saveDraft"](input)
    );
    const view = open(all, { handlers: { "coach.reviews.saveDraft": save.handler } });
    await user.type(await box(), "Boa");
    await pass(2100);
    await save.finish();
    await screen.findByText("Not saved.");
    act(() => void window.dispatchEvent(new Event("online")));
    await pass(100);
    expect(save.waiting).toHaveLength(1);
    await user.type(await box(), " semana");
    act(() => void window.dispatchEvent(new Event("online")));
    await pass(5000);
    expect(save.waiting).toHaveLength(1);
    fails = false;
    await save.finish();
    while (save.waiting.length > 0) await save.finish();
    expect(view.sent("saveDraft").slice(1)).toEqual([
      { ...INES, was: "", text: "Boa" },
      { ...INES, was: "Boa", text: "Boa semana" },
    ]);
    expect(text(all)).toBe("Boa semana");
  });

  it("is not sent again and again to someone who is not their client any more", async () => {
    const { sent } = await notSaved(clients(), () => refuse(404, "CLIENT_NOT_FOUND"));
    await pass(600_000);
    expect(sent("saveDraft")).toHaveLength(1);
  });

  it("is named in Portuguese", async () => {
    open(clients(), { wrapper: Portuguese, handlers: { "coach.reviews.saveDraft": down } });
    await user.type(await screen.findByRole("textbox", { name: "Feedback" }), "Boa");
    await pass(2100);
    expect(
      await screen.findByText("O teu feedback para Ines Fictícia sobre a semana de 25/01/2027 não está guardado.")
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "Abrir a semana" })).toBeVisible();
  });
});

describe("a text that was changed on another device", () => {
  const conflict = async (all = clients()) => {
    const view = open(all);
    await user.type(await box(), "Daqui");
    all["c-ines"].saveDraft({ ...INES, was: "", text: "Do telemóvel" });
    await pass(2100);
    const other = await screen.findByRole("group", { name: "This feedback was changed on another device." });
    expect(other).toHaveTextContent("Do telemóvel");
    expect(await box()).toHaveValue("Daqui");
    expect(all["c-ines"].reviewWeek(WEEK).review.text).toBe("Do telemóvel");
    return view;
  };

  it("can be used instead", async () => {
    const all = clients();
    const view = await conflict(all);
    await user.click(screen.getByRole("button", { name: "Use that one" }));
    expect(await box()).toHaveValue("Do telemóvel");
    expect(screen.queryByRole("group", { name: /another device/ })).toBeNull();
    await user.type(await box(), "!");
    await pass(2100);
    expect(view.sent("saveDraft").at(-1)).toEqual({ ...INES, was: "Do telemóvel", text: "Do telemóvel!" });
  });

  it("can be replaced with this one", async () => {
    const all = clients();
    await conflict(all);
    await user.click(screen.getByRole("button", { name: "Keep mine" }));
    expect(await screen.findByText(SAVED)).toBeVisible();
    expect(await box()).toHaveValue("Daqui");
    expect(all["c-ines"].reviewWeek(WEEK).review.text).toBe("Daqui");
  });

  it("is not replaced by typing on, nor by marking", async () => {
    const view = await conflict();
    const saves = view.sent("saveDraft").length;
    await user.type(await box(), " e dali");
    await pass(2100);
    expect(view.sent("saveDraft")).toHaveLength(saves);
    expect(await markButton()).toBeDisabled();
    expect(await box()).toHaveValue("Daqui e dali");
  });
});

describe("marking a week as reviewed", () => {
  it("publishes the text and closes the week", async () => {
    const all = clients();
    const { sent } = open(all);
    await user.type(await box(), " Boa semana ");
    await user.click(await markButton());
    expect(await screen.findByText("You marked this week on Feb 3, 2027.")).toBeVisible();
    expect(screen.getAllByText("Reviewed").length).toBeGreaterThan(0);
    expect(sent("mark")).toEqual([
      expect.objectContaining({ ...INES, text: "Boa semana", version: all["c-ines"].reviewWeek(WEEK).version }),
    ]);
    // Nothing is left to mark until the text changes.
    expect(screen.queryByRole("button", { name: "Mark as reviewed" })).toBeNull();
    await user.type(await box(), "!");
    expect(await markButton()).toBeEnabled();
  });

  it("needs no feedback and no weekly check-in, and says that none was sent", async () => {
    const all = clients();
    open(all);
    await user.click(await markButton());
    expect(await screen.findByText("You marked this week on Feb 3, 2027.")).toBeVisible();
    expect(all["c-ines"].reviewWeek(WEEK).review).toMatchObject({ state: "reviewed", published: null });
  });

  it("says beside the button whether the weekly check-in was sent", async () => {
    const all = clients();
    const { queryClient } = open(all);
    await markButton();
    expect(screen.getByText("Weekly check-in not sent.")).toBeVisible();
    all["c-ines"].weeklies.set(WEEK, {
      adherence: 8, hunger: 4, sleepQuality: 7, energy: 6, stress: 3, drive: 9, summary: null,
    });
    await act(() => queryClient.refetchQueries());
    await waitFor(() => expect(screen.queryByText("Weekly check-in not sent.")).toBeNull());
  });

  it("is refused when the week has changed, and shows where", async () => {
    const all = clients();
    const { sent } = open(all);
    await user.type(await box(), "Boa semana");
    all["c-ines"].days.set("2027-01-27", { ...NO_DAY, steps: 11000 });
    await user.click(await markButton());
    const title = await screen.findByText("This week changed after you opened it. Your text is still here.");
    const note = title.closest<HTMLElement>("[role=alert]")!;
    expect(all["c-ines"].reviewWeek(WEEK).review.published).toBeNull();
    expect(await box()).toHaveValue("Boa semana");
    const marked = [...document.querySelectorAll("mark")];
    expect(marked.map(({ textContent }) => textContent)).toEqual([
      "9000 (changed)",
      "+1000 (changed)",
      "11000 (changed)",
    ]);
    await user.click(within(note).getByRole("button", { name: "Go to the first change" }));
    expect(marked[0]).toHaveFocus();
    const refusedToast = /^The numbers changed since you opened this week/;
    expect(screen.getByText(refusedToast)).toBeVisible();
    // The coach has seen it now.
    await user.click(await markButton());
    expect(await screen.findByText("You marked this week on Feb 3, 2027.")).toBeVisible();
    expect(sent("mark")).toHaveLength(2);
    expect(all["c-ines"].reviewWeek(WEEK).review.published).toBe("Boa semana");
    await waitFor(() => expect(document.querySelector("mark")).toBeNull());
    await waitFor(() => expect(screen.queryByText(refusedToast)).toBeNull(), { timeout: 500 });
  });

  it("names a change that came with a look at the page, before anyone marks", async () => {
    const all = clients();
    const { queryClient } = open(all);
    await markButton();
    all["c-ines"].days.set("2027-01-19", { ...NO_DAY, weightKg: 82, steps: 8000 });
    await act(() => queryClient.refetchQueries());
    expect(await screen.findByText(/^This week changed after you opened it/)).toBeVisible();
    expect(document.querySelector("mark")).toHaveTextContent("82.00 (changed)");
  });

  it("marks a score of the week before that changed", async () => {
    const all = clients();
    const scores = { adherence: 8, hunger: 4, sleepQuality: 7, energy: 6, stress: 3, drive: 9 };
    for (const week of [EARLIER, WEEK]) {
      all["c-ines"].weeklies.set(week, { ...scores, summary: "Escrito" });
    }
    const { queryClient } = open(all);
    await markButton();
    // The page does not show the note of that week, so it is no change here.
    all["c-ines"].weeklies.set(EARLIER, { ...scores, summary: "Outro" });
    await act(() => queryClient.refetchQueries());
    expect(screen.queryByText(/^This week changed after you opened it/)).toBeNull();

    all["c-ines"].weeklies.set(EARLIER, { ...scores, stress: 8, summary: "Outro" });
    await act(() => queryClient.refetchQueries());
    expect(await screen.findByText(/^This week changed after you opened it/)).toBeVisible();
    const marks = [...document.querySelectorAll("mark")];
    expect(marks.map(({ textContent }) => textContent)).toEqual(["last week 8 (changed)"]);
    await user.click(screen.getByRole("button", { name: "Go to the first change" }));
    expect(marks[0]).toHaveFocus();
  });

  describe("the way to the first change", () => {
    const scores = { adherence: 8, hunger: 4, sleepQuality: 7, energy: 6, stress: 3, drive: 9 };
    const leads = () => screen.queryByRole("button", { name: "Go to the first change" });
    /** Opens the week, changes something, and reads it again. */
    const changed = async (
      all: ReturnType<typeof clients>,
      change: () => void,
      options?: Parameters<typeof open>[1]
    ) => {
      const { queryClient } = open(all, options);
      await markButton();
      change();
      await act(() => queryClient.refetchQueries());
      await screen.findByText(/^This week changed after you opened it/);
    };
    const inDetail = "The change is in a detail that is not shown here.";

    const workout = (weekStart: string) => ({
      id: weekStart, templateId: "t", templateName: "A", status: "Completed" as const,
      localDate: weekStart, weekStart,
      exercises: [{
        exerciseId: "squat", name: "Agachamento", mode: "Reps" as const,
        sets: [{ setNumber: 1, externalLoadKg: 80, actualReps: 8, actualSeconds: null, rpe: null }],
      }],
    });
    type Client = ReviewedClient;
    it.each<[string, (client: Client) => void, (client: Client) => void]>([
      ["a day", () => {}, ({ days }) => days.set("2027-01-27", { ...NO_DAY, carbsG: 9 })],
      ["the last value of the week, cleared", () => {}, ({ days }) => {
        days.delete("2027-01-25");
        days.delete("2027-01-26");
      }],
      ["the check-in, sent", () => {}, ({ weeklies }) => weeklies.set(WEEK, { ...scores, summary: null })],
      [
        "a note, written",
        ({ weeklies }) => weeklies.set(WEEK, { ...scores, summary: null }),
        ({ weeklies }) => weeklies.set(WEEK, { ...scores, summary: "Escrito" }),
      ],
      ["a workout", () => {}, ({ workouts }) => workouts.push(workout(WEEK))],
      ["a workout of the week before", () => {}, ({ workouts }) => workouts.push(workout(EARLIER))],
    ])("leads to %s", async (_, before, change) => {
      const all = clients();
      before(all["c-ines"]);
      await changed(all, () => change(all["c-ines"]));
      await user.click(leads()!);
      expect(document.activeElement?.tagName).toBe("MARK");
      expect(document.activeElement).toBe(document.querySelector("mark"));
      expect(screen.queryByText(inDetail)).toBeNull();
    });

    it("leads to a note that the client removed", async () => {
      const all = clients();
      const { weeklies } = all["c-ines"];
      weeklies.set(WEEK, { ...scores, summary: "Escrito" });
      await changed(all, () => weeklies.set(WEEK, { ...scores, summary: null }));
      await user.click(leads()!);
      expect(document.activeElement).toHaveTextContent("Note removed (changed)");
      // It is a change, and not something to read on the next visit.
      cleanup();
      open(all);
      await markButton();
      expect(screen.queryByText(/Note removed/)).toBeNull();
    });

    it("says so when the page does not show what changed", async () => {
      const all = clients();
      let other = "";
      await changed(all, () => (other = " and an effort"), {
        handlers: {
          "coach.reviews.week": () => {
            const answer = all["c-ines"].reviewWeek(WEEK);
            return { ...answer, version: answer.version + other };
          },
        },
      });
      expect(screen.getByText(inDetail)).toBeVisible();
      expect(leads()).toBeNull();
      expect(screen.queryByText("The changed values are marked.")).toBeNull();
    });

    it("says so when a score changed that stands beside no score of this week", async () => {
      const all = clients();
      const { weeklies } = all["c-ines"];
      weeklies.set(EARLIER, { ...scores, summary: null });
      await changed(all, () => weeklies.set(EARLIER, { ...scores, stress: 9, summary: null }));
      expect(screen.getByText(inDetail)).toBeVisible();
      expect(leads()).toBeNull();
    });
  });

  it("marks an answer of the weekly check-in that changed", async () => {
    const all = clients();
    const { weeklies } = all["c-ines"];
    const answers = {
      adherence: 8, hunger: 4, sleepQuality: 7, energy: 6, stress: 3, drive: 9, summary: null,
    };
    weeklies.set(WEEK, answers);
    const { queryClient } = open(all);
    await markButton();
    weeklies.set(WEEK, { ...answers, stress: 8 });
    await act(() => queryClient.refetchQueries());
    await screen.findByText(/^This week changed after you opened it/);
    const marks = [...document.querySelectorAll("mark")];
    expect(marks.map(({ textContent }) => textContent)).toEqual(["8 (changed)"]);
  });

  it("does not take another client's week for a change of this one", async () => {
    const all = clients();
    all["c-rui"].days.set("2027-01-27", { ...NO_DAY, weightKg: 60 });
    const view = open(all);
    await markButton();
    // Nothing on the page has to wait for the next one, so nothing starts over by itself.
    const rui = { clientId: "c-rui" };
    view.queryClient.setQueryData(getQueryKey(api.coach.clients.get, rui, "query"), all["c-rui"].client);
    view.queryClient.setQueryData(
      getQueryKey(api.coach.reviews.week, { ...rui, date: WEEK }, "query"),
      all["c-rui"].reviewWeek(WEEK)
    );
    view.show(page({ ...rui, weekStart: WEEK }));
    expect(screen.getByRole("link", { name: "Rui Inventado" })).toBeVisible();
    expect(screen.getAllByText(/^60/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/^This week changed after you opened it/)).toBeNull();
    expect(document.querySelector("mark")).toBeNull();
  });

  it("saves the text as a draft when it fails", async () => {
    const all = clients();
    const { sent } = open(all, { handlers: { "coach.reviews.mark": () => refuse(503, "WRITE_BUSY") } });
    await user.type(await box(), "Boa semana");
    // As a screen reader does it: the box is not left, which would save it first.
    fireEvent.click(await markButton());
    await pass(100);
    expect(sent("mark")).toHaveLength(1);
    expect(sent("saveDraft")).toEqual([]);
    await pass(2100);
    expect(sent("saveDraft")).toEqual([{ ...INES, was: "", text: "Boa semana" }]);
    expect(all["c-ines"].reviewWeek(WEEK).review).toMatchObject({ state: "draft", published: null });
  });

  it("is not sent while the coach has to choose between two texts", async () => {
    const all = clients();
    const save = later(reviewHandlers(all)["coach.reviews.saveDraft"]);
    const { sent } = open(all, { handlers: { "coach.reviews.saveDraft": save.handler } });
    await user.type(await box(), "Daqui");
    // Leaving the box sends it, so the mark waits behind it.
    await user.click(await markButton());
    expect(save.waiting).toHaveLength(1);
    all["c-ines"].saveDraft({ ...INES, was: "", text: "Do telemóvel" });
    await save.finish();
    expect(await screen.findByRole("group", { name: /another device/ })).toHaveTextContent("Do telemóvel");
    await pass(5000);
    expect(sent("mark")).toEqual([]);
    expect(all["c-ines"].reviewWeek(WEEK).review).toMatchObject({
      text: "Do telemóvel",
      published: null,
    });
  });

  it("keeps the text when it fails", async () => {
    const all = clients();
    open(all, { handlers: { "coach.reviews.mark": down } });
    await user.type(await box(), "Boa semana");
    await user.click(await markButton());
    await waitFor(async () => expect(await markButton()).toBeEnabled());
    expect(await box()).toHaveValue("Boa semana");
    expect(screen.queryByText(/^You marked this week/)).toBeNull();
  });
});

describe("opening a reviewed week again", () => {
  const reviewed = (weekStart: string) => {
    const all = clients();
    const week = { ...INES, weekStart };
    const client = all["c-ines"];
    client.mark({ ...week, was: "", text: "Boa", version: client.reviewWeek(weekStart).version });
    return { all, week };
  };

  it("lets the client change it, and keeps what they read", async () => {
    const { all, week } = reviewed(WEEK);
    const { sent } = open(all, { week });
    await user.click(await screen.findByRole("button", { name: "Open the week again" }));
    expect(await screen.findByText("Your client can change this week again.")).toBeVisible();
    expect(sent("reopen")).toEqual([week]);
    expect(all["c-ines"].reviewWeek(WEEK).review).toMatchObject({ state: "reopened", published: "Boa" });
    expect(await markButton()).toBeEnabled();
  });

  it("is not offered for a week that the client can no longer change", async () => {
    const { all, week } = reviewed(EARLIER);
    open(all, { week });
    expect(await screen.findByText("Your client can no longer change this week.")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Open the week again" })).toBeNull();
  });

  it("says so when it fails", async () => {
    const { all, week } = reviewed(WEEK);
    open(all, { week, handlers: { "coach.reviews.reopen": refused("CLIENT_NOT_FOUND") } });
    await user.click(await screen.findByRole("button", { name: "Open the week again" }));
    expect(await screen.findByText(/^This person is not your client/)).toBeVisible();
  });
});

describe("the text of the box", () => {
  it("is in Portuguese", async () => {
    open(clients(), { wrapper: Portuguese });
    await user.type(await screen.findByRole("textbox", { name: "Feedback" }), "Boa");
    await pass(2100);
    expect(await screen.findByText("Rascunho guardado. O teu cliente não o vê.")).toBeVisible();
    expect(screen.getByText("Check-in semanal por enviar.")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Marcar como revista" }));
    expect(await screen.findByRole("button", { name: "Reabrir a semana" })).toBeVisible();
  });

  it("comes from the messages", async () => {
    const all = clients();
    open(all, { wrapper: Marked });
    const text = await screen.findByRole("textbox");
    await user.type(text, "Daqui");
    all["c-ines"].saveDraft({ ...INES, was: "", text: "Dali" });
    all["c-ines"].days.set("2027-01-27", { ...NO_DAY, steps: 11000 });
    await pass(2100);
    await screen.findByText("Dali");
    expect(
      untranslatedText([
        "Dali", "Daqui", "Ines Fictícia",
        ...["Mon", "Tues", "Wednes", "Thurs", "Fri", "Satur", "Sun"].map((day) => `${day}day, January`),
        ...["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun", "Jan"],
      ])
    ).toEqual([]);
  });
});
