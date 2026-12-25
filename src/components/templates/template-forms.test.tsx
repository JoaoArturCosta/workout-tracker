import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { refuse, renderWithApi } from "@/test/api";
import { Marked, untranslatedText } from "@/test/locale";
import { CreateTemplateForm } from "./create-template-form";
import { EditTemplateForm } from "./edit-template-form";
import { ExerciseSelectionDialog, type ListedExercise } from "./exercise-selection-dialog";

vi.mock("@/lib/session-client", () => ({
  useSession: () => ({ status: "authenticated", data: { user: { id: "me" } } }),
}));

const EXERCISE = "10000000-0000-4000-8000-000000000001";
const TEMPLATE = "20000000-0000-4000-8000-000000000001";
const exercise = (over = {}) => ({
  id: EXERCISE,
  name: "Bench Press",
  muscleGroup: "chest",
  equipment: "Barbell",
  isCustom: false,
  userId: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  ...over,
});
const row = {
  id: "30000000-0000-4000-8000-000000000001",
  templateId: TEMPLATE,
  exerciseId: EXERCISE,
  orderIndex: 0,
  sets: 3,
  mode: "Reps",
  repsMin: 8,
  repsMax: 12,
  targetSeconds: null,
  rpeTarget: null,
  restTimeSeconds: 90,
  exercise: exercise(),
};
const template = {
  id: TEMPLATE,
  name: "Push",
  dayNumber: 2,
  updatedAt: "2027-01-02T10:00:00.123Z",
  template_exercises: [row],
};

const showEdit = (over = {}, options?: Parameters<typeof renderWithApi>[2]) =>
  renderWithApi(<EditTemplateForm templateId={TEMPLATE} onSuccess={vi.fn()} />, {
    "exercise.getAll": () => [exercise()],
    "template.getById": () => template,
    "template.getAll": () => [],
    "template.update": () => template,
    ...over,
  }, options);
const saves = (request: ReturnType<typeof vi.fn>, path: string) =>
  request.mock.calls.filter(([called]) => called === path);
const box = (label: string) => screen.findByLabelText(label);

describe("template form", () => {
  it("saves with the optional RPE target left empty", async () => {
    const user = userEvent.setup();
    const { request } = showEdit();
    const rpe = await box("RPE target");
    await user.type(rpe, "8");
    await user.clear(rpe);
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(saves(request, "template.update")).toHaveLength(1));
    expect(saves(request, "template.update")[0][1]).toEqual({
      id: TEMPLATE,
      updatedAt: template.updatedAt,
      data: {
        name: "Push",
        dayNumber: 2,
        exercises: [
          {
            exerciseId: EXERCISE,
            orderIndex: 0,
            sets: 3,
            mode: "Reps",
            repsMin: 8,
            repsMax: 12,
            targetSeconds: null,
            rpeTarget: null,
            restTimeSeconds: 90,
          },
        ],
      },
    });
  });

  it("says which number is missing instead of doing nothing", async () => {
    const user = userEvent.setup();
    const { request } = showEdit();
    await user.clear(await box("Sets"));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await box("Sets")).toHaveAccessibleDescription("Enter a whole number from 1 to 20.");
    expect(saves(request, "template.update")).toHaveLength(0);
  });

  it("asks for the seconds of a Duration exercise", async () => {
    const user = userEvent.setup();
    const { request } = showEdit();
    await user.click(await box("Mode"));
    await user.click(await screen.findByRole("option", { name: "Duration" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(async () =>
      expect(await box("Target seconds")).toHaveAccessibleDescription(
        "Enter a whole number from 1 to 3600."
      )
    );
    await user.type(await box("Target seconds"), "45");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(saves(request, "template.update")).toHaveLength(1));
  });

  it("refuses a rep range that is upside down", async () => {
    const user = userEvent.setup();
    const { request } = showEdit();
    const max = await box("Rep max");
    await user.clear(max);
    await user.type(max, "5");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(max).toHaveAccessibleDescription("Rep max must be at least rep min.")
    );
    expect(saves(request, "template.update")).toHaveLength(0);
  });

  it("explains a refused number when it is left, and not while it is typed", async () => {
    const user = userEvent.setup();
    const { request } = showEdit();
    const rest = await box("Rest seconds");
    expect(rest).toHaveAttribute("type", "text");
    expect(rest).toHaveAttribute("inputmode", "numeric");
    await user.clear(rest);
    await user.type(rest, "90.5");
    expect(rest).not.toHaveAccessibleDescription();
    await user.tab();
    await waitFor(() =>
      expect(rest).toHaveAccessibleDescription("Enter a whole number from 0 to 3600.")
    );
    // It stays as typed, to be corrected, and is right again without leaving.
    expect(rest).toHaveValue("90.5");
    await user.type(rest, "{Backspace}{Backspace}");
    await waitFor(() => expect(rest).not.toHaveAccessibleDescription());
    await user.clear(rest);
    expect(rest).not.toHaveAccessibleDescription();
    expect(saves(request, "template.update")).toHaveLength(0);
  });

  it("explains nothing about a field that was only passed through", async () => {
    const user = userEvent.setup();
    renderWithApi(<CreateTemplateForm onSuccess={vi.fn()} />, { "exercise.getAll": () => [] });
    await user.click(await box("Template name"));
    await user.tab();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByText("Enter a name.")).toBeNull();
  });

  it("accepts the rep range once its other end is right", async () => {
    const user = userEvent.setup();
    showEdit();
    const max = await box("Rep max");
    await user.clear(max);
    await user.type(max, "5");
    await user.tab();
    await waitFor(() => expect(max).toHaveAccessibleDescription(/at least/));
    const min = await box("Rep min");
    await user.clear(min);
    await user.type(min, "4");
    await waitFor(() => expect(max).not.toHaveAccessibleDescription());
  });

  it("keeps a wrong number as it was typed when its exercise moves", async () => {
    const user = userEvent.setup();
    const other = { ...row, id: "r2", mode: "Duration", repsMin: null, repsMax: null, targetSeconds: 30 };
    showEdit({ "template.getById": () => ({ ...template, template_exercises: [row, other] }) });
    const [first] = await screen.findAllByLabelText("Sets");
    await user.clear(first);
    await user.type(first, "x");
    await user.click(screen.getAllByRole("button", { name: "Move exercise down" })[0]);
    await waitFor(() => expect(screen.getAllByLabelText("Sets")[1]).toHaveValue("x"));
  });

  it.each([
    ["TEMPLATE_COACHED", 409, /^Your coach wrote this template/],
    ["TEMPLATE_CHANGED", 409, /^This template has changed since you opened it/],
    ["EXERCISE_REPEATED", 409, /^This template has the same exercise twice/],
    ["EXERCISE_NOT_AVAILABLE", 404, /^This template has an exercise that is not available/],
    ["TEMPLATE_NOT_FOUND", 404, "This template is not available."],
    ["23505", 500, "Something went wrong. Please try again."],
  ])("keeps what was typed and says why after %s", async (code, status, sentence) => {
    const user = userEvent.setup();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const onSuccess = vi.fn();
    let read = 0;
    renderWithApi(<EditTemplateForm templateId={TEMPLATE} onSuccess={onSuccess} />, {
      "exercise.getAll": () => [exercise()],
      "template.getById": () => ({ ...template, coached: read++ > 0 }),
      "template.update": () => refuse(status, code, 'duplicate key "secret"'),
    });
    await user.type(await box("Template name"), " mine");
    await user.clear(await box("Sets"));
    await user.type(await box("Sets"), "5");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText(sentence)).toBeVisible();
    expect(await box("Template name")).toHaveValue("Push mine");
    expect(await box("Sets")).toHaveValue("5");
    expect(screen.getByRole("button", { name: "Save changes" })).toBeEnabled();
    expect(onSuccess).not.toHaveBeenCalled();
    expect(document.body).not.toHaveTextContent("secret");
    log.mockRestore();
  });

  it("names an exercise of the template while the list is not there", async () => {
    showEdit({ "exercise.getAll": () => new Promise(() => {}) });
    expect(await screen.findByText("1. Bench Press")).toBeVisible();
  });

  it("has no text outside the messages", async () => {
    const user = userEvent.setup();
    showEdit({}, { wrapper: Marked });
    const data = ["Bench Press", "Barbell"];
    await screen.findByLabelText("⟦Sets⟧");
    expect(untranslatedText(data)).toEqual([]);
    await user.clear(screen.getByLabelText("⟦Template name⟧"));
    await user.clear(screen.getByLabelText("⟦Sets⟧"));
    await user.clear(screen.getByLabelText("⟦Rep max⟧"));
    await user.type(screen.getByLabelText("⟦Rep max⟧"), "1");
    await user.type(screen.getByLabelText("⟦RPE target⟧"), "1");
    await user.click(screen.getByRole("button", { name: "⟦Save changes⟧" }));
    await screen.findByText("⟦Enter a name.⟧");
    expect(untranslatedText(data)).toEqual([]);
    await user.click(screen.getByLabelText("⟦Mode⟧"));
    await user.click(await screen.findByRole("option", { name: "⟦Duration⟧" }));
    expect(await screen.findByLabelText("⟦Target seconds⟧")).toBeVisible();
    expect(untranslatedText(data)).toEqual([]);
    await user.click(screen.getByLabelText("⟦Day⟧"));
    await screen.findByRole("option", { name: "⟦Day 5⟧" });
    expect(untranslatedText(data)).toEqual([]);
  });

  it("keeps a chosen day, and the version it opened, when the template is read again", async () => {
    const user = userEvent.setup();
    let now = template;
    const { queryClient, request } = showEdit({
      "template.getById": () => now,
    });
    await user.click(await box("Day"));
    await user.click(await screen.findByRole("option", { name: "Day 5" }));
    now = { ...template, name: "Changed elsewhere", updatedAt: "2027-01-03T00:00:00.000Z" };
    await queryClient.refetchQueries();
    await waitFor(() => expect(saves(request, "template.getById")).toHaveLength(2));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(await box("Day")).toHaveTextContent("Day 5");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(saves(request, "template.update")[0]?.[1]).toMatchObject({
        updatedAt: template.updatedAt,
        data: { name: "Push", dayNumber: 5 },
      })
    );
  });

  it("says the template could not be read, and reads it again", async () => {
    const user = userEvent.setup();
    let broken = true;
    showEdit({
      "template.getById": () => {
        if (broken) throw new Error("down");
        return template;
      },
    });
    expect(await screen.findByText("Could not load your template.")).toBeVisible();
    broken = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByLabelText("Template name")).toHaveValue("Push");
  });

  it("creates a template on the selected day", async () => {
    const user = userEvent.setup();
    const { request } = renderWithApi(
      <CreateTemplateForm selectedDay={3} onSuccess={vi.fn()} />,
      { "exercise.getAll": () => [exercise()], "template.create": () => template }
    );
    await user.click(screen.getByRole("button", { name: "Create template" }));
    expect(await screen.findByText("Enter a name.")).toBeVisible();
    await user.type(await box("Template name"), "Legs");
    await user.click(screen.getByRole("button", { name: "Create template" }));
    await waitFor(() =>
      expect(saves(request, "template.create")).toEqual([
        ["template.create", { name: "Legs", dayNumber: 3, exercises: [] }],
      ])
    );
  });
});

describe("exercise dialog", () => {
  const listed = (over: Partial<ListedExercise> = {}): ListedExercise => ({
    id: EXERCISE,
    name: "Bench Press",
    muscleGroup: "chest",
    equipment: "Barbell",
    isCustom: false,
    own: false,
    ...over,
  });
  const open = async (exercises: ListedExercise[], over = {}, wrapper?: typeof Marked) => {
    const user = userEvent.setup();
    const onExerciseSelect = vi.fn();
    const view = renderWithApi(
      <ExerciseSelectionDialog
        trigger={<button>Add</button>}
        exercises={{ data: exercises, isError: false, fetchStatus: "idle", refetch: vi.fn() }}
        onExerciseSelect={onExerciseSelect}
      />,
      { "exercise.update": () => exercises[0], ...over },
      { wrapper }
    );
    await user.click(screen.getByRole("button", { name: "Add" }));
    return { user, onExerciseSelect, ...view };
  };
  const names = () => screen.queryAllByRole("heading", { level: 4 }).map((h) => h.textContent);

  it("offers only the exercises it was given, and filters them itself", async () => {
    const { user, request, onExerciseSelect } = await open([
      listed({ id: "a", name: "Bench Press" }),
      listed({ id: "b", name: "Leg Press", muscleGroup: "legs" }),
      listed({ id: "c", name: "Plank", muscleGroup: "core" }),
    ]);
    expect(names()).toEqual(["Bench Press", "Leg Press", "Plank"]);
    await user.click(screen.getByLabelText("Muscle group"));
    await user.click(await screen.findByRole("option", { name: "Legs" }));
    expect(names()).toEqual(["Leg Press"]);
    await user.click(screen.getByLabelText("Muscle group"));
    await user.click(await screen.findByRole("option", { name: "All muscles" }));
    await user.type(screen.getByPlaceholderText("Search exercises..."), "press");
    expect(names()).toEqual(['Create "press"', "Bench Press", "Leg Press"]);
    expect(request).not.toHaveBeenCalled();
    await user.click(screen.getByText("Leg Press"));
    expect(onExerciseSelect).toHaveBeenCalledWith(expect.objectContaining({ id: "b" }));
  });

  it("offers to change only what this person made", async () => {
    await open([
      listed({ id: "a", name: "Mine", isCustom: true, own: true }),
      listed({ id: "b", name: "Theirs", isCustom: true }),
    ]);
    expect(screen.getByRole("button", { name: "Edit Mine" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Edit Theirs" })).toBeNull();
  });

  it("clears the equipment of a custom exercise", async () => {
    const { user, request } = await open([listed({ name: "Mine", isCustom: true, own: true })]);
    await user.click(screen.getByRole("button", { name: "Edit Mine" }));
    await user.clear(screen.getByLabelText("Equipment"));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(saves(request, "exercise.update")[0]?.[1]).toEqual({
        id: EXERCISE,
        data: { name: "Mine", muscleGroup: "chest", equipment: null },
      })
    );
  });

  it("keeps the change and says why it was refused", async () => {
    const { user } = await open([listed({ name: "Mine", isCustom: true, own: true })], {
      "exercise.update": () => refuse(409, "EXERCISE_IN_USE", "secret"),
    });
    await user.click(screen.getByRole("button", { name: "Edit Mine" }));
    await user.clear(screen.getByLabelText("Equipment"));
    await user.type(screen.getByLabelText("Equipment"), "Cable");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(
      await screen.findByText("Someone else uses this exercise, so only its name can change.")
    ).toBeVisible();
    expect(screen.getByLabelText("Equipment")).toHaveValue("Cable");
    expect(document.body).not.toHaveTextContent("secret");
  });

  it("creates an exercise and adds it", async () => {
    const { user, request, onExerciseSelect } = await open([], {
      "exercise.create": () => exercise({ id: "new", name: "Landmine Twist" }),
    });
    await user.type(screen.getByPlaceholderText("Search exercises..."), "Landmine Twist");
    await user.click(screen.getByText('Create "Landmine Twist"'));
    await user.click(screen.getByRole("button", { name: "Create & Add" }));
    expect(await screen.findByText("Select a muscle group.")).toBeVisible();
    await user.click(screen.getByLabelText("Muscle group"));
    await user.click(await screen.findByRole("option", { name: "Core" }));
    await user.click(screen.getByRole("button", { name: "Create & Add" }));
    await waitFor(() =>
      expect(onExerciseSelect).toHaveBeenCalledWith(expect.objectContaining({ id: "new" }))
    );
    expect(saves(request, "exercise.create")[0][1]).toEqual({
      name: "Landmine Twist",
      muscleGroup: "core",
      equipment: null,
    });
  });

  it("has no text outside the messages", async () => {
    const { user } = await open(
      [listed({ name: "Mine", isCustom: true, own: true }), listed({ id: "b", name: "Bench" })],
      {},
      Marked
    );
    const none = () => expect(untranslatedText(["Add", "Mine", "Bench", "Barbell"])).toEqual([]);
    none();
    await user.click(screen.getByRole("button", { name: "⟦Edit Mine⟧" }));
    none();
    const search = screen.getByPlaceholderText("⟦Search exercises...⟧");
    await user.type(search, "Benc");
    expect(screen.getByText("⟦Similar exercises found:⟧")).toBeVisible();
    none();
    await user.clear(search);
    await user.type(search, "zz");
    expect(screen.getByText('⟦No exercises found for "zz"⟧')).toBeVisible();
    await user.type(search, "z");
    await user.click(screen.getByText('⟦Create "zzz"⟧'));
    await user.clear(screen.getByLabelText("⟦Exercise name⟧"));
    await user.click(screen.getByRole("button", { name: "⟦Create & Add⟧" }));
    await screen.findByText("⟦Select a muscle group.⟧");
    none();
  });
});
