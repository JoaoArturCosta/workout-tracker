import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";

import { toast } from "@/components/ui/toast";
import { refuse, renderWithApi, type Handlers } from "@/test/api";
import { Marked, Portuguese, untranslatedText } from "@/test/locale";
import { ProfileTab } from "./profile-tab";

const none = {
  steps: null,
  caloriesKcal: null,
  proteinG: null,
  carbsG: null,
  fatG: null,
  sleepHours: null,
  cardioMinutesWeek: null,
  workoutsWeek: null,
  waterL: null,
};
const values = { ...none, steps: 9000, caloriesKcal: 2150, sleepHours: 7.5 };
const intake = {
  birthYear: 1991,
  heightCm: 171.5,
  goal: "Correr 10 km",
  targetWeightKg: null,
  targetDate: null,
  activityLevel: null,
  allergies: "Amendoim",
  dislikedFoods: null,
  foodRestrictions: null,
  medication: null,
};
const notes = { planLabel: "Mensal", nextPaymentDate: "2027-03-01", notes: "Prefere manhãs" };
const weeks = { current: "2027-02-01", next: "2027-02-08" };
const set = (effectiveFrom: string, setOn: string, changes = {}) => ({
  effectiveFrom,
  setOn,
  values: { ...values, ...changes },
});
const current = set("2027-01-18", "2027-01-20");
const profile = { intake, notes, targets: { weeks, current, next: null as typeof current | null } };
type Profile = {
  intake: typeof intake | null;
  notes: typeof notes | null;
  targets: { weeks: typeof weeks; current: typeof current | null; next: typeof current | null };
};
const fresh: Profile = { intake: null, notes: null, targets: { weeks, current: null, next: null } };

beforeEach(() => toast.dismiss());

const open = (
  read: () => unknown,
  handlers: Handlers = {},
  options?: Parameters<typeof renderWithApi>[2]
) => renderWithApi(<ProfileTab clientId="c-ines" />, { "coach.clients.profile": read, ...handlers }, options);
const card = async (name: string) => {
  const heading = await screen.findByRole("heading", { name });
  return within(heading.closest<HTMLElement>("[data-slot=card]")!);
};
const TARGETS = "Daily targets";
const NOTES = "Your notes";
const sent = ({ request }: ReturnType<typeof open>, path: string) =>
  request.mock.calls.filter(([called]) => called === path).map(([, input]) => input);
const replace = async (input: HTMLElement, text: string) => {
  await userEvent.click(input);
  await userEvent.keyboard(text);
};

describe("what the client wrote", () => {
  it("can be read and not changed", async () => {
    const { request } = open(() => profile);
    const about = await card("About the client");
    expect(about.getByText("Correr 10 km")).toBeVisible();
    expect(about.getByText("171.5 cm")).toBeVisible();
    expect(about.getAllByText("Not filled in")).toHaveLength(6);
    expect(about.queryByRole("textbox")).toBeNull();
    expect(about.queryByRole("button")).toBeNull();
    expect(request).toHaveBeenCalledWith("coach.clients.profile", { clientId: "c-ines" });
  });

  it("says when there is nothing yet", async () => {
    open(() => fresh);
    expect(await screen.findByText("Your client has not filled this in yet.")).toBeVisible();
    expect(screen.queryByText("Not filled in")).toBeNull();
  });
});

describe("the Daily targets", () => {
  it("saves this week whole, with only the typed field changed", async () => {
    const view = open(() => profile, { "coach.clients.setTargets": () => ({ ok: true }) });
    const targets = await card(TARGETS);
    expect(targets.getByRole("button", { name: "This week, from Feb 1, 2027" })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    expect(targets.getByText("Set on Jan 20, 2027")).toBeVisible();
    await replace(targets.getByLabelText("Sleep (h)"), "8,5");
    await userEvent.click(targets.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Saved")).toBeVisible();
    expect(sent(view, "coach.clients.setTargets")).toEqual([
      { clientId: "c-ines", effectiveFrom: "2027-02-01", values: { ...values, sleepHours: 8.5 } },
    ]);
  });

  it("starts next week from this week's, and keeps the fields that were not changed", async () => {
    const view = open(() => profile, { "coach.clients.setTargets": () => ({ ok: true }) });
    const targets = await card(TARGETS);
    await userEvent.click(targets.getByRole("button", { name: "Next week, from Feb 8, 2027" }));
    expect(targets.getByText(/^Next week keeps this week's targets/)).toBeVisible();
    expect(targets.getByLabelText("Calories (kcal)")).toHaveValue("2150");
    await replace(targets.getByLabelText("Steps per day"), "10000");
    await userEvent.click(targets.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(sent(view, "coach.clients.setTargets")).toEqual([
        { clientId: "c-ines", effectiveFrom: "2027-02-08", values: { ...values, steps: 10000 } },
      ])
    );
  });

  it("shows next week's own once they are set", async () => {
    open(() => ({
      ...profile,
      targets: { weeks, current, next: set("2027-02-08", "2027-02-03", { steps: 11000 }) },
    }));
    const targets = await card(TARGETS);
    expect(targets.getByLabelText("Steps per day")).toHaveValue("9000");
    await userEvent.click(targets.getByRole("button", { name: /^Next week/ }));
    expect(targets.getByLabelText("Steps per day")).toHaveValue("11000");
    expect(targets.getByText("Set on Feb 3, 2027")).toBeVisible();
  });

  it("starts empty before the first ones", async () => {
    const view = open(() => fresh, { "coach.clients.setTargets": () => ({ ok: true }) });
    const targets = await card(TARGETS);
    expect(targets.getByText("No targets set.")).toBeVisible();
    await userEvent.type(targets.getByLabelText("Workouts per week"), "3");
    await userEvent.click(targets.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(sent(view, "coach.clients.setTargets")).toEqual([
        { clientId: "c-ines", effectiveFrom: "2027-02-01", values: { ...none, workoutsWeek: 3 } },
      ])
    );
  });

  it("keeps a draft for each week", async () => {
    open(() => profile);
    const targets = await card(TARGETS);
    const steps = () => targets.getByLabelText("Steps per day");
    await replace(steps(), "8000");
    await userEvent.click(targets.getByRole("button", { name: /^Next week/ }));
    expect(steps()).toHaveValue("9000");
    await replace(steps(), "12000");
    await userEvent.click(targets.getByRole("button", { name: /^This week/ }));
    expect(steps()).toHaveValue("8000");
    await userEvent.click(targets.getByRole("button", { name: /^Next week/ }));
    expect(steps()).toHaveValue("12000");
  });

  it("keeps what was typed for a week that passed, for the week the coach picks", async () => {
    let read: Profile = profile;
    const view = open(() => read, {
      "coach.clients.setTargets": ({ effectiveFrom }: { effectiveFrom: string }) => {
        if (effectiveFrom !== "2027-02-01") return { ok: true };
        read = {
          ...profile,
          targets: { weeks: { current: "2027-02-08", next: "2027-02-15" }, current, next: null },
        };
        return refuse(409, "TARGETS_WEEK_PASSED");
      },
    });
    const targets = await card(TARGETS);
    await replace(targets.getByLabelText("Steps per day"), "8000");
    await userEvent.click(targets.getByRole("button", { name: "Save" }));
    expect(await targets.findByText(/^This week has passed/)).toBeVisible();
    expect(targets.getByLabelText("Steps per day")).toHaveValue("8000");
    // Neither week is chosen for the coach.
    expect(targets.queryByRole("button", { pressed: true })).toBeNull();
    expect(targets.getByRole("button", { name: "Save" })).toBeDisabled();
    await userEvent.click(targets.getByRole("button", { name: "This week, from Feb 8, 2027" }));
    expect(targets.queryByText(/^This week has passed/)).toBeNull();
    await userEvent.click(targets.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(sent(view, "coach.clients.setTargets")[1]).toEqual({
        clientId: "c-ines",
        effectiveFrom: "2027-02-08",
        values: { ...values, steps: 8000 },
      })
    );
  });

  it("takes a number that starts with the stored one, and has nothing to save once it is put back", async () => {
    open(() => profile);
    const targets = await card(TARGETS);
    const sleep = targets.getByLabelText("Sleep (h)");
    await replace(sleep, "7.55");
    expect(sleep).toHaveValue("7.55");
    expect(targets.getByRole("button", { name: "Save" })).toBeEnabled();
    await userEvent.keyboard("{Backspace}");
    expect(sleep).toHaveValue("7.5");
    expect(targets.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("refuses a number with a point for the thousands", async () => {
    const view = open(() => profile);
    const targets = await card(TARGETS);
    await replace(targets.getByLabelText("Steps per day"), "10.000");
    await userEvent.click(targets.getByRole("button", { name: "Save" }));
    expect(await targets.findByText("Enter a whole number from 0 to 100000.")).toBeVisible();
    expect(sent(view, "coach.clients.setTargets")).toEqual([]);
  });
});

describe("the coach's notes", () => {
  it("are sent without the fields that were not typed, which can be newer elsewhere", async () => {
    const view = open(() => profile, { "coach.clients.updateNotes": () => ({ ok: true }) });
    const own = await card(NOTES);
    expect(own.getByText("Only you see this. Your client does not.")).toBeVisible();
    expect(own.getByLabelText("Plan name")).toHaveValue("Mensal");
    expect(own.getByLabelText("Next payment date")).toHaveValue("2027-03-01");
    await userEvent.type(own.getByLabelText("Private notes"), ". Dorme pouco");
    await userEvent.click(own.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Saved")).toBeVisible();
    expect(sent(view, "coach.clients.updateNotes")).toEqual([
      { clientId: "c-ines", notes: "Prefere manhãs. Dorme pouco" },
    ]);
  });

  it("keep a newer note when a page that is out of date changes the payment date", async () => {
    let stored = notes;
    const view = open(() => ({ ...profile, notes: stored }), {
      "coach.clients.updateNotes": ({ nextPaymentDate }: typeof notes) => {
        stored = { ...stored, nextPaymentDate };
        return { ok: true };
      },
    });
    const own = await card(NOTES);
    // Written on another device after this page was read.
    stored = { ...stored, notes: "Lesionou o joelho" };
    fireEvent.change(own.getByLabelText("Next payment date"), { target: { value: "2027-04-01" } });
    await userEvent.click(own.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(own.getByLabelText("Private notes")).toHaveValue("Lesionou o joelho")
    );
    expect(stored).toEqual({ ...notes, notes: "Lesionou o joelho", nextPaymentDate: "2027-04-01" });
    expect(sent(view, "coach.clients.updateNotes")).toEqual([
      { clientId: "c-ines", nextPaymentDate: "2027-04-01" },
    ]);
  });

  it("say so once when saved again, so the messages do not cover the form", async () => {
    const view = open(() => profile, { "coach.clients.updateNotes": () => ({ ok: true }) });
    const own = await card(NOTES);
    for (const [index, text] of ["a", "b"].entries()) {
      await userEvent.type(own.getByLabelText("Private notes"), text);
      await userEvent.click(own.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(sent(view, "coach.clients.updateNotes")).toHaveLength(index + 1));
      expect(await screen.findAllByText("Saved")).toHaveLength(1);
    }
  });

  it("keep what was typed when they could not be saved", async () => {
    open(() => fresh, {
      "coach.clients.updateNotes": () => {
        throw new Error("down");
      },
    });
    const own = await card(NOTES);
    await userEvent.type(own.getByLabelText("Plan name"), "Trimestral");
    await userEvent.click(own.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/^Can't reach the server/)).toBeVisible();
    expect(own.getByLabelText("Plan name")).toHaveValue("Trimestral");
  });
});

it("shows nothing of a client who ended the coaching", async () => {
  let ended = false;
  open(() => (ended ? refuse(404, "CLIENT_NOT_FOUND") : profile), {
    "coach.clients.updateNotes": () => {
      ended = true;
      return refuse(404, "CLIENT_NOT_FOUND");
    },
  });
  const own = await card(NOTES);
  await userEvent.type(own.getByLabelText("Plan name"), "x");
  await userEvent.click(own.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(screen.queryByText("Correr 10 km")).toBeNull());
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.getAllByText(/^This person is not your client/)[0]).toBeVisible();
});

it("does not show again what it showed on an earlier visit", async () => {
  let read: () => unknown = () => profile;
  const { show } = open(() => read());
  await screen.findByText("Correr 10 km");
  show(null);
  await new Promise((done) => setTimeout(done, 5));
  read = () => new Promise(() => {});
  show(<ProfileTab clientId="c-ines" />);
  expect(await screen.findByText("Loading the profile…")).toBeVisible();
  expect(screen.queryByText("Correr 10 km")).toBeNull();
});

it.each([
  ["the notes", NOTES, "Private notes", "updateNotes"],
  ["the targets", TARGETS, "Steps per day", "setTargets"],
])("leaves nothing in memory of %s it saved, once the page is left", async (_, title, name, save) => {
  const view = open(() => profile, { [`coach.clients.${save}`]: () => ({ ok: true }) });
  const form = await card(title);
  await userEvent.type(form.getByLabelText(name), "1");
  await userEvent.click(form.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(sent(view, `coach.clients.${save}`)).toHaveLength(1));
  view.show(null);
  const { queryClient } = view;
  await waitFor(() =>
    expect([
      ...queryClient.getQueryCache().getAll().map(({ state }) => state.data),
      ...queryClient.getMutationCache().getAll().map(({ state }) => state.variables),
    ]).toEqual([])
  );
});

it("does not look empty when it could not be read", async () => {
  open(() => {
    throw new Error("down");
  });
  expect(await screen.findByRole("button", { name: "Try again" })).toBeVisible();
  expect(screen.queryByText(/has not filled this in/)).toBeNull();
});

describe("the text of the tab", () => {
  const DATA = ["Correr 10 km", "Amendoim", "Prefere manhãs"];
  it("comes from the messages", async () => {
    open(() => profile, {}, { wrapper: Marked });
    await screen.findByText("⟦Daily targets⟧");
    await userEvent.click(screen.getByRole("button", { name: /Next week/ }));
    expect(untranslatedText(DATA)).toEqual([]);
  });

  it("is Portuguese for a Portuguese coach", async () => {
    open(() => profile, {}, { wrapper: Portuguese });
    const targets = await card("Metas diárias");
    expect(targets.getByLabelText("Sono (h)")).toHaveValue("7,5");
    expect(targets.getByRole("button", { name: "Esta semana, desde 01/02/2027" })).toBeVisible();
    expect(screen.getByLabelText("Notas privadas")).toHaveValue("Prefere manhãs");
  });
});
