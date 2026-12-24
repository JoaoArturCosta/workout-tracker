import { act, configure, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { toast } from "@/components/ui/toast";
import { INTAKE_LIMITS, NOTES_LIMITS } from "@/lib/coaching/limits";
import en from "@/messages/en.json";
import { refuse, renderWithApi, type Handlers } from "@/test/api";
import { Marked, Portuguese, untranslatedText } from "@/test/locale";
import ProfilePage from "./profile";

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

// Each refusal is read out too: 100 ms after it shows, a copy of its text stays on
// the page for seconds. These tests are about the form.
configure({ defaultIgnore: "script, style, [data-ui-sdk-announcer]" });

const values = {
  steps: 9000,
  caloriesKcal: 2150,
  proteinG: 140,
  carbsG: null,
  fatG: null,
  sleepHours: 7.5,
  cardioMinutesWeek: null,
  workoutsWeek: 0,
  waterL: null,
};
const weeks = { current: "2027-02-01", next: "2027-02-08" };
const noTargets = { weeks, current: null, next: null };
const intake = {
  birthYear: 1991,
  heightCm: 171.5,
  goal: "Correr 10 km",
  targetWeightKg: 64.25,
  targetDate: "2027-06-30",
  activityLevel: null,
  allergies: "Amendoim",
  dislikedFoods: null,
  foodRestrictions: null,
  medication: null,
};
const blank = { intake: null, targets: noTargets };

beforeEach(() => {
  toast.dismiss();
  auth.session = { status: "authenticated", data: { user: { id: "me" } } };
});

const open = (
  get: () => unknown,
  handlers: Handlers = {},
  options?: Parameters<typeof renderWithApi>[2]
) => renderWithApi(<ProfilePage />, { "coaching.profile.get": get, ...handlers }, options);
const field = (name: string) => screen.findByLabelText(name);
const save = () => screen.getByRole("button", { name: /^(Save|Guardar)$/ });
const sent = ({ request }: ReturnType<typeof open>) =>
  request.mock.calls.filter(([path]) => path === "coaching.profile.updateIntake").map(([, input]) => input);

/** What the browser still holds of the answers and of what was sent. */
const inMemory = ({ queryClient }: ReturnType<typeof open>) => [
  ...queryClient.getQueryCache().getAll().map(({ state }) => state.data),
  ...queryClient.getMutationCache().getAll().map(({ state }) => state.variables),
];

describe("the intake", () => {
  it("shows what is stored, in the reader's language", async () => {
    open(() => ({ ...blank, intake }), {}, { wrapper: Portuguese });
    expect(await field("Altura (cm)")).toHaveValue("171,5");
    expect(await field("Peso-alvo (kg)")).toHaveValue("64,25");
    expect(await field("Data do peso-alvo")).toHaveValue("2027-06-30");
    expect(await field("Alergias")).toHaveValue("Amendoim");
    expect(await field("Medicação")).toHaveValue("");
  });

  it("sends only what was typed, with a comma read as a decimal", async () => {
    let stored: object = { ...blank, intake };
    const view = open(() => stored, {
      "coaching.profile.updateIntake": (changes: object) => {
        stored = { ...blank, intake: { ...intake, ...changes } };
        return { ok: true };
      },
    });
    const height = await field("Height (cm)");
    expect(save()).toBeDisabled();
    await userEvent.click(height);
    await userEvent.keyboard("168,5");
    await userEvent.type(await field("Medication"), "  Nenhuma ");
    await userEvent.clear(await field("Allergies"));
    await userEvent.click(save());
    expect(await screen.findByText("Saved")).toBeVisible();
    expect(sent(view)).toEqual([{ heightCm: 168.5, medication: "Nenhuma", allergies: null }]);
    // The stored values are back in the fields, and there is nothing left to save.
    await waitFor(() => expect(screen.getByLabelText("Medication")).toHaveValue("Nenhuma"));
    expect(save()).toBeDisabled();
  });

  it("explains a refused value when it is left, and not while it is typed", async () => {
    const view = open(() => blank);
    const height = await field("Height (cm)");
    await userEvent.type(height, "17");
    const refusal = "Enter a number from 100 to 250, with at most 1 decimal place.";
    expect(screen.queryByText(refusal)).toBeNull();
    await userEvent.tab();
    expect(await screen.findByText(refusal)).toBeVisible();
    expect(height).toBeInvalid();
    await userEvent.click(save());
    expect(height).toHaveFocus();
    expect(sent(view)).toEqual([]);
    await userEvent.type(height, "0");
    expect(screen.queryByText(refusal)).toBeNull();
    // Once it was right, it is a new value again.
    await userEvent.type(height, "{Backspace}");
    expect(screen.queryByText(refusal)).toBeNull();
  });

  it.each([
    ["Birth year", "1991,5", "Enter a whole number from 1900 to 2100."],
    ["Target weight (kg)", "64,255", "Enter a number from 20 to 400, with at most 2 decimal places."],
  ])("refuses %s of %s", async (name, text, refusal) => {
    open(() => blank);
    await userEvent.type(await field(name), text);
    await userEvent.tab();
    expect(await screen.findByText(refusal)).toBeVisible();
  });

  it("refuses a text that is too long, and keeps it", async () => {
    open(() => blank);
    const goal = await field("Goal");
    const long = "a".repeat(1001);
    fireEvent.change(goal, { target: { value: long } });
    fireEvent.blur(goal);
    expect(await screen.findByText("Write at most 1000 characters.")).toBeVisible();
    expect(goal).toHaveValue(long);
  });

  it("does not take half a date for an empty one", async () => {
    const view = open(() => ({ ...blank, intake }));
    const date = await field("Target weight date");
    // What a browser reports for "30/06/----".
    Object.defineProperty(date, "validity", { configurable: true, value: { badInput: true } });
    fireEvent.change(date, { target: { value: "" } });
    fireEvent.blur(date);
    expect(await screen.findByText("Enter a full date from Jan 1, 2000 to Dec 31, 2100.")).toBeVisible();
    await userEvent.click(save());
    expect(sent(view)).toEqual([]);
  });

  it("notices half a date in a field that was empty", async () => {
    const view = open(() => blank);
    const date = await field("Target weight date");
    await userEvent.type(await field("Goal"), "Correr");
    Object.defineProperty(date, "validity", { configurable: true, value: { badInput: true } });
    // The browser sends no change: the value was empty and still is.
    fireEvent.keyUp(date, { key: "3" });
    await userEvent.click(save());
    expect(await screen.findByText(/^Enter a full date/)).toBeVisible();
    expect(sent(view)).toEqual([]);
    // The half date is taken out again, so the rest can be saved.
    Object.defineProperty(date, "validity", { configurable: true, value: { badInput: false } });
    fireEvent.keyUp(date, { key: "Backspace" });
    await userEvent.click(save());
    await waitFor(() => expect(sent(view)).toEqual([{ goal: "Correr" }]));
  });

  it("keeps what was typed when it could not be saved", async () => {
    let down = true;
    const view = open(() => blank, {
      "coaching.profile.updateIntake": () => {
        if (down) throw new Error("down");
        return { ok: true };
      },
    });
    await userEvent.type(await field("Allergies"), "Amendoim");
    await userEvent.click(save());
    expect(await screen.findByText("Can't reach the server. Try again when connected.")).toBeVisible();
    expect(await field("Allergies")).toHaveValue("Amendoim");
    down = false;
    await waitFor(() => expect(save()).toBeEnabled());
    await userEvent.click(save());
    await waitFor(() => expect(sent(view)).toHaveLength(2));
  });

  it("keeps what was typed while it was saving", async () => {
    let answer = () => {};
    let stored: object = blank;
    const view = open(() => stored, {
      "coaching.profile.updateIntake": (changes: object) =>
        new Promise((done) => {
          answer = () => {
            stored = { ...blank, intake: { ...intake, ...changes } };
            done({ ok: true });
          };
        }),
    });
    const goal = await field("Goal");
    await userEvent.type(goal, "Correr");
    await userEvent.type(await field("Allergies"), "Leite");
    await userEvent.click(save());
    await waitFor(() => expect(sent(view)).toHaveLength(1));
    await userEvent.type(goal, " mais");
    await act(async () => answer());
    await screen.findByText("Saved");
    expect(goal).toHaveValue("Correr mais");
    await waitFor(() => expect(save()).toBeEnabled());
    await userEvent.click(save());
    await waitFor(() => expect(sent(view)).toHaveLength(2));
    expect(sent(view)[1]).toEqual({ goal: "Correr mais" });
  });

  it("does not send a field that was typed and put back", async () => {
    let stored = intake;
    const view = open(() => ({ ...blank, intake: stored }), {
      "coaching.profile.updateIntake": () => ({ ok: true }),
    });
    const goal = await field("Goal");
    await userEvent.type(goal, "!");
    expect(save()).toBeEnabled();
    await userEvent.type(goal, "{Backspace}");
    expect(goal).toHaveValue("Correr 10 km");
    expect(save()).toBeDisabled();
    // Written on another device after this page was read.
    stored = { ...intake, goal: "Correr 21 km" };
    await userEvent.type(await field("Medication"), "Nenhuma");
    await userEvent.click(save());
    await waitFor(() => expect(goal).toHaveValue("Correr 21 km"));
    expect(sent(view)).toEqual([{ medication: "Nenhuma" }]);
  });

  it("keeps a field that was put back while the other value was saving", async () => {
    let answer = () => {};
    let stored = intake;
    const view = open(() => ({ ...blank, intake: stored }), {
      "coaching.profile.updateIntake": (changes: object) =>
        new Promise((done) => {
          answer = () => {
            stored = { ...stored, ...changes };
            done({ ok: true });
          };
        }),
    });
    const goal = await field("Goal");
    await userEvent.type(goal, "!");
    await userEvent.click(save());
    await waitFor(() => expect(sent(view)).toEqual([{ goal: "Correr 10 km!" }]));
    await userEvent.type(goal, "{Backspace}");
    await act(async () => answer());
    await screen.findByText("Saved");
    expect(goal).toHaveValue("Correr 10 km");
    await waitFor(() => expect(save()).toBeEnabled());
    await userEvent.click(save());
    await waitFor(() => expect(sent(view)[1]).toEqual({ goal: "Correr 10 km" }));
  });

  it("can be skipped, until something is stored", async () => {
    const first = open(() => blank);
    expect(await screen.findByRole("link", { name: "Skip for now" })).toHaveAttribute("href", "/");
    first.unmount();
    open(() => ({ ...blank, intake }));
    await field("Goal");
    expect(screen.queryByRole("link", { name: "Skip for now" })).toBeNull();
  });
});

describe("the Daily targets", () => {
  const set = (effectiveFrom: string, setOn: string, changes = {}) => ({
    effectiveFrom,
    setOn,
    values: { ...values, ...changes },
  });

  it("shows those in force and since when, without the ones not set", async () => {
    open(() => ({ ...blank, targets: { weeks, current: set("2027-01-18", "2027-01-20"), next: null } }));
    const week = await screen.findByRole("region", { name: "This week" });
    expect(week).toHaveTextContent("Set on Jan 20, 2027");
    expect(week).toHaveTextContent("Calories2150 kcal");
    expect(week).toHaveTextContent("Sleep7.5 h");
    // Zero is a target. No number is none.
    expect(week).toHaveTextContent("Workouts per week0");
    expect(week).not.toHaveTextContent("Water");
    expect(screen.queryByRole("region", { name: /^Next week/ })).toBeNull();
  });

  it("shows those of next week once the coach has set them", async () => {
    open(() => ({
      ...blank,
      targets: {
        weeks,
        current: set("2027-01-18", "2027-01-20"),
        next: set("2027-02-08", "2027-02-03", { steps: 10000 }),
      },
    }));
    const next = await screen.findByRole("region", { name: "Next week, from Feb 8, 2027" });
    expect(next).toHaveTextContent("Steps per day10000");
    expect(next).toHaveTextContent("Set on Feb 3, 2027");
    expect(within(screen.getByRole("region", { name: "This week" })).getByText("9000")).toBeVisible();
  });

  it("says that there are none", async () => {
    open(() => blank);
    expect(await screen.findByText("No targets set.")).toBeVisible();
  });
});

describe("who sees what", () => {
  it("has nowhere to show what the coach keeps to themself", async () => {
    const secret = { planLabel: "Plano Xpto", nextPaymentDate: "2031-03-03", notes: "Faltou duas vezes" };
    // Even if the server sent them.
    open(() => ({
      ...secret,
      notes: secret,
      coachNotes: secret,
      intake: { ...intake, ...secret },
      targets: {
        weeks,
        current: { effectiveFrom: weeks.current, setOn: weeks.current, values: { ...values, ...secret }, ...secret },
        next: null,
      },
    }));
    await field("Goal");
    const inputs = [...document.querySelectorAll<HTMLInputElement>("input, textarea")];
    const page = document.body.textContent + inputs.map(({ value }) => value).join();
    for (const words of [secret.planLabel, secret.notes, "2031"]) expect(page).not.toContain(words);
    for (const name of Object.keys(NOTES_LIMITS) as (keyof typeof NOTES_LIMITS)[]) {
      expect(page).not.toContain(en.profileField[name]);
    }
    expect(inputs).toHaveLength(Object.keys(INTAKE_LIMITS).length);
  });

  it("says so in one sentence to a person without a coach", async () => {
    open(() => null);
    expect(await screen.findByText(/^You have no coach right now/)).toBeVisible();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByRole("link", { name: "Back to home" })).toHaveAttribute("href", "/");
  });

  it("closes when the coaching ended while the form was open", async () => {
    let ended = false;
    open(() => (ended ? null : { ...blank, intake }), {
      "coaching.profile.updateIntake": () => {
        ended = true;
        return refuse(404, "RELATIONSHIP_NOT_FOUND");
      },
    });
    await userEvent.type(await field("Medication"), "x");
    await userEvent.click(save());
    expect(await screen.findByText(/^This coaching no longer exists/)).toBeVisible();
    expect(await screen.findByText(/^You have no coach right now/)).toBeVisible();
  });

  it("does not show again what it showed on an earlier visit", async () => {
    let read: () => unknown = () => ({ ...blank, intake });
    const { show } = open(() => read());
    expect(await field("Goal")).toHaveValue("Correr 10 km");
    show(null);
    await new Promise((done) => setTimeout(done, 5));
    read = () => new Promise(() => {});
    show(<ProfilePage />);
    expect(await screen.findByText("Loading your profile…")).toBeVisible();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it.each([
    ["was saved", () => ({ ok: true })],
    ["could not be saved", () => refuse(500, "INTERNAL_SERVER_ERROR")],
  ])("leaves nothing in memory of what %s, once the page is left", async (_, answer) => {
    const view = open(() => ({ ...blank, intake }), { "coaching.profile.updateIntake": answer });
    await userEvent.type(await field("Medication"), "Ibuprofeno");
    await userEvent.click(save());
    await waitFor(() => expect(sent(view)).toHaveLength(1));
    view.show(null);
    await waitFor(() => expect(inMemory(view)).toEqual([]));
  });

  it("asks a visitor to sign in, and reads nothing", () => {
    auth.session = { status: "unauthenticated", reason: "signed-out", data: null };
    const { request } = open(() => blank);
    expect(screen.getByText("Sign in to see your profile.")).toBeVisible();
    expect(request).not.toHaveBeenCalled();
  });

  it("does not look empty when it could not be read", async () => {
    let down = true;
    open(() => {
      if (down) throw new Error("down");
      return blank;
    });
    const retry = await screen.findByRole("button", { name: "Try again" });
    expect(screen.queryByText(/^You have no coach/)).toBeNull();
    down = false;
    await userEvent.click(retry);
    expect(await field("Goal")).toBeVisible();
  });
});

describe("the text of the page", () => {
  const full = {
    intake,
    targets: {
      weeks,
      current: { effectiveFrom: "2027-01-18", setOn: "2027-01-20", values },
      next: { effectiveFrom: weeks.next, setOn: "2027-02-03", values },
    },
  };
  it("comes from the messages", async () => {
    const view = open(() => full, {}, { wrapper: Marked });
    expect(await screen.findByRole("heading", { name: "⟦Your profile⟧" })).toBeVisible();
    await screen.findByText("⟦This week⟧");
    const height = screen.getByLabelText(/Height/);
    await userEvent.clear(height);
    await userEvent.type(height, "1");
    await userEvent.tab();
    await screen.findByText(/⟦Enter a number/);
    // React puts what a textarea holds in its text.
    expect(untranslatedText([intake.goal, intake.allergies])).toEqual([]);
    view.unmount();
    open(() => null, {}, { wrapper: Marked });
    await screen.findByText(/⟦You have no coach/);
    expect(untranslatedText()).toEqual([]);
  });

  it("is Portuguese for a Portuguese client", async () => {
    open(() => full, {}, { wrapper: Portuguese });
    const week = await screen.findByRole("region", { name: "Esta semana" });
    expect(week).toHaveTextContent("Definidas a 20/01/2027");
    expect(week).toHaveTextContent("Sono7,5 h");
    expect(screen.getByRole("heading", { name: "O teu perfil" })).toBeVisible();
  });
});
