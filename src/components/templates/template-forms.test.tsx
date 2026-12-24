import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { renderWithApi } from "@/test/api";
import { CreateTemplateForm } from "./create-template-form";
import { EditTemplateForm } from "./edit-template-form";
import { ExerciseSelectionDialog } from "./exercise-selection-dialog";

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
const template = { id: TEMPLATE, name: "Push", dayNumber: 2, template_exercises: [row] };

const showEdit = (over = {}) =>
  renderWithApi(<EditTemplateForm templateId={TEMPLATE} onSuccess={vi.fn()} />, {
    "exercise.getAll": () => [exercise()],
    "template.getById": () => template,
    "template.update": () => template,
    ...over,
  });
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
    expect(await box("Sets")).toHaveAccessibleDescription("Enter a number");
    expect(saves(request, "template.update")).toHaveLength(0);
  });

  it("asks for the seconds of a Duration exercise", async () => {
    const user = userEvent.setup();
    const { request } = showEdit();
    await user.click(await box("Mode"));
    await user.click(await screen.findByRole("option", { name: "Duration" }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(async () =>
      expect(await box("Target seconds")).toHaveAccessibleDescription("Enter the target seconds")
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
      expect(max).toHaveAccessibleDescription("Rep max must be at least rep min")
    );
    expect(saves(request, "template.update")).toHaveLength(0);
  });

  it("keeps a chosen day when the template is read again", async () => {
    const user = userEvent.setup();
    let name = "Push";
    const { queryClient, request } = showEdit({
      "template.getById": () => ({ ...template, name }),
    });
    await user.click(await box("Day"));
    await user.click(await screen.findByRole("option", { name: "Day 5" }));
    name = "Changed elsewhere";
    await queryClient.refetchQueries();
    await waitFor(() => expect(saves(request, "template.getById")).toHaveLength(2));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(await box("Day")).toHaveTextContent("Day 5");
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
    expect(await screen.findByText("Enter a name")).toBeVisible();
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
  const open = async (exercises: unknown[]) => {
    const user = userEvent.setup();
    const view = renderWithApi(
      <ExerciseSelectionDialog trigger={<button>Add</button>} onExerciseSelect={vi.fn()} />,
      { "exercise.getAll": () => exercises, "exercise.update": () => exercises[0] }
    );
    await user.click(screen.getByRole("button", { name: "Add" }));
    return { user, ...view };
  };

  it("offers to edit only your own custom exercises", async () => {
    await open([
      exercise({ id: "a", name: "Mine", isCustom: true, userId: "me" }),
      exercise({ id: "b", name: "Theirs", isCustom: true, userId: "them" }),
    ]);
    await screen.findByText("Theirs");
    expect(screen.getByRole("button", { name: "Edit Mine" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Edit Theirs" })).toBeNull();
  });

  it("clears the equipment of a custom exercise", async () => {
    const { user, request } = await open([
      exercise({ name: "Mine", isCustom: true, userId: "me" }),
    ]);
    const card = (await screen.findByText("Mine")).closest('[data-slot="card"]')!;
    await user.click(card.querySelector("button")!);
    await user.clear(screen.getByDisplayValue("Barbell"));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(saves(request, "exercise.update")[0]?.[1]).toEqual({
        id: EXERCISE,
        data: { name: "Mine", muscleGroup: "chest", equipment: null },
      })
    );
  });
});
