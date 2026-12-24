import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";

import { toast } from "@/components/ui/toast";
import type { RouterOutputs } from "@/lib/trpc";
import { refuse, renderWithApi, type Handlers } from "@/test/api";
import { Marked, Portuguese, untranslatedText } from "@/test/locale";
import { TrainingTab } from "./training-tab";

type Log = RouterOutputs["coach"]["training"]["log"];
type Workout = Log["workouts"][number];
type Template = RouterOutputs["coach"]["programme"]["list"][number];
const CLIENT = "c-ines";

const template = (id: string, name: string, over: Partial<Template> = {}): Template => ({
  id,
  name,
  dayNumber: 1,
  archivedAt: null,
  editable: true,
  template_exercises: [],
  ...over,
});
/** Each set is [load, reps]. */
const reps = (exerciseId: string, name: string, ...sets: [number, number][]) => ({
  exerciseId,
  name,
  mode: "Reps" as const,
  sets: sets.map(([externalLoadKg, actualReps], index) => ({
    setNumber: index + 1,
    externalLoadKg,
    actualReps,
    actualSeconds: null,
    rpe: 8,
  })),
});
const plank = (seconds: number) => ({
  exerciseId: "e-plank",
  name: "Plank",
  mode: "Duration" as const,
  sets: [{ setNumber: 1, externalLoadKg: 0, actualReps: null, actualSeconds: seconds, rpe: null }],
});
const workout = (id: string, localDate: string, weekStart: string, over: Partial<Workout> = {}): Workout => ({
  id,
  templateId: "t-lower",
  templateName: "Lower",
  status: "Completed",
  localDate,
  weekStart,
  exercises: [],
  ...over,
});

const recent: Log = {
  weeks: [
    { weekStart: "2027-02-15", index: 3 },
    { weekStart: "2027-02-08", index: 2 },
  ],
  hasEarlier: true,
  workouts: [
    workout("w5", "2027-02-16", "2027-02-15", {
      status: "Partial",
      exercises: [reps("e-squat", "Back squat", [62.5, 8], [62.5, 6])],
    }),
    workout("w4", "2027-02-12", "2027-02-08", {
      exercises: [plank(45), reps("e-squat", "Squat", [60, 8])],
    }),
    workout("w3", "2027-02-11", "2027-02-08", { templateId: "t-upper", exercises: [reps("e-row", "Row", [40, 10])] }),
    workout("w2", "2027-02-09", "2027-02-08", { exercises: [reps("e-squat", "Squat", [57.5, 8])] }),
  ],
};
const first: Log = {
  weeks: [{ weekStart: "2027-02-01", index: 1 }],
  hasEarlier: false,
  workouts: [workout("w1", "2027-02-02", "2027-02-01", { exercises: [reps("e-lunge", "Lunge", [20, 12])] })],
};
const log = ({ until }: { until: string | null }) => (until === null ? recent : first);
const templates = [
  template("t-first", "Mobility"),
  template("t-lower", "Lower"),
  template("t-upper", "Upper", { archivedAt: "2027-02-14T00:00:00.000Z" as never }),
];

beforeEach(() => toast.dismiss());

const open = (over: Handlers = {}, options?: Parameters<typeof renderWithApi>[2]) => ({
  user: userEvent.setup(),
  ...renderWithApi(
    <TrainingTab clientId={CLIENT} />,
    { "coach.programme.list": () => templates, "coach.training.log": log, ...over },
    options
  ),
});
/** The text of each cell by row, a paragraph per line. */
const grid = async () =>
  within(await screen.findByRole("table"))
    .getAllByRole("row")
    .map((row) =>
      [...row.children].map((cell) => {
        const lines = [...cell.querySelectorAll("p")].map((line) => line.textContent);
        return lines.length ? lines.join("\n") : cell.textContent;
      })
    );
const asked = (request: { mock: { calls: unknown[][] } }) =>
  request.mock.calls.filter(([path]) => path === "coach.training.log").map(([, input]) => input);

describe("the training of a client", () => {
  it("has one row per exercise, one column per week, and every set", async () => {
    const { request } = open();
    expect(await grid()).toEqual([
      [
        "Exercise",
        "Week 3\nfrom Feb 15, 2027\nTrained Feb 16, 2027 Partial",
        "Week 2\nfrom Feb 8, 2027\nTrained Feb 12, 2027\nTrained Feb 9, 2027",
      ],
      ["Back squat", "62.5 × 8\n62.5 × 6", "Feb 12, 2027\n60 × 8\nFeb 9, 2027\n57.5 × 8"],
      ["Plank", "", "Feb 12, 2027\n0 × 45 sec\nFeb 9, 2027\n—"],
    ]);
    expect(screen.getAllByRole("rowheader").map((one) => one.textContent)).toEqual(["Back squat", "Plank"]);
    expect(asked(request)).toEqual([{ clientId: CLIENT, until: null }]);
  });

  it("opens on the template of the newest workout, and shows another when picked", async () => {
    const { user } = open();
    const picker = await screen.findByRole("combobox", { name: "Template" });
    expect(picker).toHaveTextContent("Lower");
    await user.click(picker);
    expect((await screen.findAllByRole("option")).map((one) => one.textContent)).toEqual([
      "Mobility", "Lower", "Upper (archived)",
    ]);
    await user.click(screen.getByRole("option", { name: "Upper (archived)" }));
    expect((await grid()).slice(1)).toEqual([["Row", "", "40 × 10"]]);
  });

  it("adds the earlier weeks, asked from the day before the oldest one", async () => {
    const { user, request } = open();
    await grid();
    await user.click(screen.getByRole("button", { name: "Earlier weeks" }));
    expect(await screen.findByRole("rowheader", { name: "Lunge" })).toBeVisible();
    const rows = await grid();
    expect(rows[0][3]).toBe("Week 1\nfrom Feb 1, 2027\nTrained Feb 2, 2027");
    expect(rows[1]).toHaveLength(4);
    expect(rows[3]).toEqual(["Lunge", "", "", "20 × 12"]);
    expect(asked(request)[1]).toEqual({ clientId: CLIENT, until: "2027-02-07" });
    expect(screen.queryByRole("button", { name: "Earlier weeks" })).toBeNull();
  });

  it("keeps the weeks it has when earlier ones do not load, and asks again", async () => {
    let down = true;
    const { user } = open({
      "coach.training.log": (input: { until: string | null }) => {
        if (input.until && down) throw new Error("down");
        return log(input);
      },
    });
    await grid();
    await user.click(screen.getByRole("button", { name: "Earlier weeks" }));
    const retry = await screen.findByRole("button", { name: "Try again" });
    expect(await grid()).toHaveLength(3);
    down = false;
    await user.click(retry);
    expect(await screen.findByRole("rowheader", { name: "Lunge" })).toBeVisible();
  });

  it("never leaves out a week when a new one begins while it is open", async () => {
    let begun = false;
    const next: Log = {
      weeks: [{ weekStart: "2027-02-22", index: 4 }, recent.weeks[0]],
      hasEarlier: true,
      workouts: [],
    };
    const { user, queryClient } = open({
      "coach.training.log": (input: { until: string | null }) =>
        begun && input.until === null ? next : log(input),
    });
    await grid();
    await user.click(screen.getByRole("button", { name: "Earlier weeks" }));
    await screen.findByRole("rowheader", { name: "Lunge" });
    begun = true;
    await queryClient.refetchQueries();
    // Week 2 is on no page now, so week 1 waits until it is asked for again.
    expect(await screen.findByRole("button", { name: "Earlier weeks" })).toBeVisible();
    expect(screen.queryByText("Lunge")).toBeNull();
  });

  it.each([
    ["no template", { "coach.programme.list": () => [] }, /^This client has no templates yet/],
    [
      "no week yet",
      { "coach.training.log": () => ({ weeks: [], hasEarlier: false, workouts: [] }) },
      "The coaching has not started yet.",
    ],
    [
      "no workout of the template",
      { "coach.training.log": () => ({ ...recent, workouts: [] }) },
      "No workout from this template in these weeks.",
    ],
  ] as [string, Handlers, string | RegExp][])("says so when there is %s", async (_, over, text) => {
    open(over);
    expect(await screen.findByText(text)).toBeVisible();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("shows nothing of a client who has ended the coaching", async () => {
    let ended = false;
    const { queryClient } = open({
      "coach.training.log": (input: { until: string | null }) =>
        ended ? refuse(404, "CLIENT_NOT_FOUND") : log(input),
    });
    await grid();
    ended = true;
    await queryClient.refetchQueries();
    expect(await screen.findByText(/^This person is not your client/)).toBeVisible();
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByRole("combobox")).toBeNull();
  });
});

describe("its text", () => {
  it("comes from the messages", async () => {
    open({}, { wrapper: Marked });
    await grid();
    const dates = ["Feb 15, 2027", "Feb 16, 2027", "Feb 8, 2027", "Feb 12, 2027", "Feb 9, 2027"];
    expect(untranslatedText(["Lower", "Back squat", "Plank", "62.5 ×", "57.5 ×", "60 ×", "0 ×", ...dates])).toEqual([]);
  });

  it("is Portuguese for a Portuguese coach, with a decimal comma", async () => {
    open({}, { wrapper: Portuguese });
    const rows = await grid();
    expect(rows[0]).toEqual([
      "Exercício",
      "Semana 3\ndesde 15/02/2027\nTreino em 16/02/2027 Parcial",
      "Semana 2\ndesde 08/02/2027\nTreino em 12/02/2027\nTreino em 09/02/2027",
    ]);
    expect(rows[1][1]).toBe("62,5 × 8\n62,5 × 6");
    expect(rows[2][2]).toBe("12/02/2027\n0 × 45 s\n09/02/2027\n—");
  });
});
