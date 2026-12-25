import { onlineManager } from "@tanstack/react-query";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { toast } from "@/components/ui/toast";
import { refuse, renderWithApi, type Handlers } from "@/test/api";
import { down } from "@/test/checkins";
import { Marked, Portuguese, untranslatedText } from "@/test/locale";
import { BodyWeightCard } from "./body-weight-card";

vi.mock("@/lib/session-client", () => ({
  useSession: () => ({ status: "authenticated", data: { user: { id: "me" } } }),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => (
    <a href={to}>{children}</a>
  ),
}));

const user = userEvent.setup();
const itIs = (time: string) => vi.setSystemTime(new Date(`${time}:00`));
beforeEach(() => {
  toast.dismiss();
  vi.useFakeTimers({ toFake: ["Date"] });
  itIs("2027-02-03T23:58");
});
afterEach(() => {
  vi.useRealTimers();
  onlineManager.setOnline(true);
});

const relationship = {
  relationshipId: "r",
  coachName: "Rui Fictício",
  startDate: "2027-02-01",
  checkinWeekday: 1,
};
const status = (value: object | null) => ({
  "coaching.status": () => ({ coach: null, relationship: value }),
});
const open = (handlers: Handlers = {}, options?: Parameters<typeof renderWithApi>[2]) =>
  renderWithApi(
    <BodyWeightCard />,
    { ...status(null), "checkin.saveDay": () => ({ ok: true }), ...handlers },
    options
  );
const sent = ({ request }: ReturnType<typeof open>) =>
  request.mock.calls.filter(([path]) => path === "checkin.saveDay").map(([, input]) => input);
const field = () => screen.findByLabelText("Weight (kg)");
const save = () => screen.getByRole("button", { name: "Save" });

describe("without a coach", () => {
  it("saves the weight, and nothing else, on the day of this device", async () => {
    const view = open();
    expect(await field()).toHaveAccessibleDescription(
      "One weight a day. If you save again today, it replaces the first."
    );
    expect(save()).toBeDisabled();
    await user.type(await field(), "80,25");
    await user.click(save());
    expect(await screen.findByText("Saved")).toBeVisible();
    expect(sent(view)).toEqual([{ date: "2027-02-03", values: { weightKg: 80.25 } }]);
    await waitFor(() => expect(screen.getByLabelText("Weight (kg)")).toHaveValue(""));
    expect(save()).toBeDisabled();
    // It is health data, so it does not stay after the page is left.
    view.show(<p>another page</p>);
    await waitFor(() => expect(view.queryClient.getMutationCache().getAll()).toEqual([]));
  });

  it("reads the date again when it is saved, not when the page was opened", async () => {
    const view = open();
    await user.type(await field(), "80");
    itIs("2027-02-04T00:05");
    await user.click(save());
    await waitFor(() =>
      expect(sent(view)).toEqual([{ date: "2027-02-04", values: { weightKg: 80 } }])
    );
  });

  it.each([
    ["when the server can't be reached", down, "Can't reach the server. Try again when connected."],
    ["when the clock is days off", () => refuse(409, "CHECKIN_DAY_NOT_OPEN"), "Your weight was not saved, because the date on this device seems to be wrong. Correct it and try again."],
  ])("keeps what was typed %s", async (_, answer, message) => {
    const view = open({ "checkin.saveDay": answer });
    await user.type(await field(), "80.5");
    await user.click(save());
    expect(await screen.findByText(message)).toBeVisible();
    expect(await field()).toHaveValue("80.5");
    await user.click(save());
    await waitFor(() => expect(sent(view)).toHaveLength(2));
  });

  it("explains a clock that is days off in Portuguese too", async () => {
    open(
      { "checkin.saveDay": () => refuse(409, "CHECKIN_DAY_NOT_OPEN") },
      { wrapper: Portuguese }
    );
    await user.type(await screen.findByLabelText("Peso (kg)"), "80,5");
    await user.click(screen.getByRole("button", { name: "Guardar" }));
    expect(
      await screen.findByText(
        "O teu peso não foi guardado, porque a data deste dispositivo parece estar errada. Corrige-a e tenta novamente."
      )
    ).toBeVisible();
  });

  // Sent later, it would be the weight of a day that is over.
  it("fails at once without a connection, and does not send it later", async () => {
    const view = open({ "checkin.saveDay": down });
    await user.type(await field(), "80.5");
    onlineManager.setOnline(false);
    await user.click(save());
    expect(await screen.findByText(/^Can't reach the server/)).toBeVisible();
    onlineManager.setOnline(true);
    await waitFor(() => expect(save()).toBeEnabled());
    expect(sent(view)).toHaveLength(1);
  });

  it("sends one save when the button is pressed twice", async () => {
    let answer: (saved: object) => void = () => {};
    const view = open({
      "checkin.saveDay": () => new Promise((resolve) => { answer = resolve; }),
    });
    await user.type(await field(), "80");
    await user.dblClick(save());
    await waitFor(() => expect(sent(view)).toHaveLength(1));
    expect(save()).toBeDisabled();
    answer({ ok: true });
    expect(await screen.findByText("Saved")).toBeVisible();
    expect(sent(view)).toHaveLength(1);
  });

  // An empty value would clear the weight that is saved for today.
  it.each(["19.9", "400.5", "80.123", "1.000,5", "abc", " "])("does not send %j", async (value) => {
    const view = open();
    await user.type(await field(), value);
    await user.click(save());
    expect(
      await screen.findByText("Enter a number from 20 to 400, with at most 2 decimal places.")
    ).toBeVisible();
    expect(await field()).toHaveValue(value);
    expect(sent(view)).toEqual([]);
  });

  it("is in Portuguese", async () => {
    open({}, { wrapper: Portuguese });
    expect(await screen.findByLabelText("Peso (kg)")).toHaveAccessibleDescription(
      "Um peso por dia. Se voltares a guardar hoje, substitui o anterior."
    );
    expect(screen.getByRole("heading", { name: "Peso corporal" })).toBeVisible();
  });
});

it("sends a client to their check-in, and offers no second place to type it", async () => {
  open(status(relationship));
  expect(await screen.findByRole("link", { name: "Open check-in" })).toHaveAttribute(
    "href",
    "/check-in"
  );
  expect(screen.getByText("Your weight is part of your check-in.")).toBeVisible();
  expect(screen.queryByRole("textbox")).toBeNull();
});

it("keeps a weight that is being typed when the coaching starts meanwhile", async () => {
  let relation: object | null = null;
  const view = open({ "coaching.status": () => ({ coach: null, relationship: relation }) });
  await user.type(await field(), "80,5");
  relation = relationship;
  await act(() => view.queryClient.refetchQueries());
  expect(await field()).toHaveValue("80,5");
  expect(screen.queryByRole("link")).toBeNull();
  // The server takes today from a client too. Then the check-in is the one place.
  await user.click(save());
  expect(await screen.findByRole("link", { name: "Open check-in" })).toBeVisible();
  expect(sent(view)).toEqual([{ date: "2027-02-03", values: { weightKg: 80.5 } }]);
  expect(screen.queryByRole("textbox")).toBeNull();
});

it("offers neither until it knows whether there is a coach", async () => {
  let isDown = true;
  const server = status(null);
  open({ "coaching.status": () => (isDown ? down() : server["coaching.status"]()) });
  expect(await screen.findByText("Could not load your coaching.")).toBeVisible();
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.queryByRole("link")).toBeNull();
  isDown = false;
  await user.click(screen.getByRole("button", { name: "Try again" }));
  expect(await field()).toBeVisible();
});

it.each([
  ["with a coach", relationship, "link"],
  ["without", null, "textbox"],
])("takes every word from the messages %s", async (_, value, role) => {
  open(status(value), { wrapper: Marked });
  await screen.findByRole(role);
  expect(untranslatedText()).toEqual([]);
});
