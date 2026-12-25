import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { Marked, Portuguese, render, untranslatedText } from "@/test/locale";

import { useState } from "react";

import { WorkoutChecklist as ControlledChecklist, type ChecklistExercise, type WorkoutChecklistProps } from "./workout-checklist";

/** Keeps the selection, like the workout page. */
function WorkoutChecklist({ onSelectSet, ...props }: Omit<WorkoutChecklistProps, "selectedSetId" | "onSelectSet"> & { onSelectSet?: (setId: string) => void }) {
  const [selectedSetId, setSelectedSetId] = useState<string | null>(null);
  return <ControlledChecklist {...props} selectedSetId={selectedSetId} onSelectSet={(setId) => { setSelectedSetId(setId); onSelectSet?.(setId); }} />;
}

function exercise(id: string, exerciseName: string, statuses: Array<"Pending" | "Completed" | "Skipped">): ChecklistExercise {
  return {
    id,
    exerciseName,
    mode: "Reps",
    repsMin: 7,
    repsMax: 10,
    sets: statuses.map((status, index) => ({
      id: `${id}-set-${index + 1}`,
      setNumber: index + 1,
      status,
      actualReps: status === "Completed" ? 8 : null,
      externalLoadKg: status === "Completed" ? 50 : null,
    })),
  };
}

describe("WorkoutChecklist", () => {
  it("selects the global current exercise by default", () => {
    render(<WorkoutChecklist exercises={[exercise("squat", "Squat", ["Completed"]), exercise("row", "Row", ["Pending"])]} />);

    expect(screen.getByRole("button", { name: "Squat (complete)" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "Row" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("list")).toHaveAccessibleName("Row");
  });

  it("renders square exercise tiles and only the selected exercise sets", async () => {
    const user = userEvent.setup();
    render(<WorkoutChecklist exercises={[exercise("squat", "Squat", ["Pending", "Pending"]), exercise("row", "Row", ["Pending"])]} />);

    const squatTile = screen.getByRole("button", { name: "Squat" });
    const rowTile = screen.getByRole("button", { name: "Row" });
    expect(squatTile).toHaveAttribute("aria-pressed", "true");
    expect(rowTile).toHaveAttribute("aria-pressed", "false");
    expect(screen.getAllByRole("list")).toHaveLength(1);
    expect(screen.getByRole("list")).toHaveAccessibleName("Squat");
    expect(within(screen.getByRole("list")).getAllByRole("checkbox").map((checkbox) => checkbox.getAttribute("aria-label"))).toEqual(["Complete Squat set 1", "Complete Squat set 2"]);

    await user.click(rowTile);

    expect(squatTile).toHaveAttribute("aria-pressed", "false");
    expect(rowTile).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("list")).toHaveAccessibleName("Row");
    expect(within(screen.getByRole("list")).getByRole("checkbox", { name: "Complete Row set 1" })).toBeDisabled();
  });

  it("keeps every exercise tile in one responsive row", () => {
    const exercises = [
      exercise("one", "Squat", ["Pending"]),
      exercise("two", "Row", ["Pending"]),
      exercise("three", "Press", ["Pending"]),
      exercise("four", "Fly", ["Pending"]),
    ];

    render(<WorkoutChecklist exercises={exercises} />);

    const row = screen.getByLabelText("Exercises");
    expect(row).toHaveStyle({ gridTemplateColumns: "repeat(4, minmax(0, 1fr))" });
    expect(row).not.toHaveClass("overflow-x-auto");
    exercises.forEach(({ id }) => {
      expect(screen.getByTestId(`exercise-tile-${id}`).firstElementChild).toHaveClass("aspect-square", "w-full", "min-w-0");
    });
  });

  it("truncates long exercise names without replacing them with letter labels", () => {
    render(<WorkoutChecklist exercises={[exercise("one", "Incline Dumbbell Press", ["Pending"]), exercise("two", "Row", ["Pending"])]} />);

    const longNameTile = screen.getByTestId("exercise-tile-one");
    expect(within(longNameTile).getByText("Incline Dumbbell Press", { selector: "[data-exercise-label]" })).toHaveClass("truncate", "w-full");
    expect(screen.getByRole("button", { name: "Incline Dumbbell Press" })).toHaveAttribute("title", "Incline Dumbbell Press");
  });

  it("marks completed exercises and advances to the next incomplete tile", () => {
    const first = [exercise("squat", "Squat", ["Pending", "Pending"]), exercise("row", "Row", ["Pending", "Pending"])] satisfies ChecklistExercise[];
    const { rerender } = render(<WorkoutChecklist exercises={first} />);

    expect(screen.getByRole("button", { name: "Squat" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("checkbox", { name: "Complete Squat set 1" })).toBeDisabled();

    const afterSquat = [exercise("squat", "Squat", ["Completed", "Completed"]), exercise("row", "Row", ["Pending", "Pending"])] satisfies ChecklistExercise[];
    rerender(<WorkoutChecklist exercises={afterSquat} />);

    expect(screen.getByRole("button", { name: "Squat (complete)" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("exercise-complete-squat")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Row" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("list")).toHaveAccessibleName("Row");
    expect(screen.getByRole("checkbox", { name: "Complete Row set 1" })).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: "Complete Row set 2" })).toBeDisabled();
  });

  it("keeps the current set locked to global exercise order", async () => {
    const user = userEvent.setup();
    render(<WorkoutChecklist exercises={[exercise("squat", "Squat", ["Pending"]), exercise("row", "Row", ["Pending"])]} />);

    await user.click(screen.getByRole("button", { name: "Row" }));

    expect(screen.getByRole("checkbox", { name: "Complete Row set 1" })).toBeDisabled();
  });

  it("does not call an exercise complete when every set was skipped", () => {
    render(<WorkoutChecklist exercises={[exercise("squat", "Squat", ["Skipped", "Skipped"])]} />);
    expect(screen.getByRole("button", { name: "Squat (skipped)" })).toBeInTheDocument();
    expect(screen.getByText("All sets skipped")).toBeInTheDocument();
  });

  it("moves Current to the exercise completed most recently", () => {
    // Squat set 1 done earlier; Row set 1 completed out of order later —
    // Current follows Row's remaining set instead of global order.
    const squat = { ...exercise("squat", "Squat", ["Completed", "Pending"]), sets: exercise("squat", "Squat", ["Completed", "Pending"]).sets.map((set, index) => ({ ...set, completedAt: set.status === "Completed" ? new Date("2026-08-15T10:00:00.000Z").toISOString() : null, setNumber: index + 1 })) };
    const row = { ...exercise("row", "Row", ["Completed", "Pending"]), sets: exercise("row", "Row", ["Completed", "Pending"]).sets.map((set, index) => ({ ...set, completedAt: set.status === "Completed" ? new Date("2026-08-15T10:05:00.000Z").toISOString() : null, setNumber: index + 1 })) };
    render(<WorkoutChecklist exercises={[squat, row]} />);

    expect(screen.getByRole("button", { name: "Row" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("Current")).toBeInTheDocument();
  });

  it("passes skip set actions from the row menu to the parent", async () => {
    const user = userEvent.setup();
    const onSkipSet = vi.fn();

    render(<WorkoutChecklist exercises={[exercise("squat", "Squat", ["Pending"])]} onSkipSet={onSkipSet} />);

    await user.click(screen.getByRole("button", { name: "Squat set 1 options" }));
    await user.click(screen.getByRole("menuitem", { name: "Skip set" }));

    expect(onSkipSet).toHaveBeenCalledWith("squat-set-1");
  });

  it("selects any displayed set, including completed and skipped sets", async () => {
    const user = userEvent.setup();
    render(<WorkoutChecklist exercises={[exercise("squat", "Squat", ["Completed", "Skipped"])]} />);

    const completedRow = screen.getByTestId("set-row-1");
    const skippedRow = screen.getByTestId("set-row-2");
    const completedContent = within(completedRow).getByRole("button", { name: /Set 1 Reps Target 7-10/ });
    const skippedContent = within(skippedRow).getByRole("button", { name: /Set 2 Reps Target 7-10/ });
    expect(completedContent).toHaveAttribute("aria-pressed", "true");

    await user.click(skippedContent);

    expect(completedContent).toHaveAttribute("aria-pressed", "false");
    expect(skippedContent).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("Skipped")).toBeInTheDocument();
    expect(screen.getByText("50 kg · 8 reps")).toBeInTheDocument();
    expect(screen.getByTestId("set-inline-editor")).toBeInTheDocument();
  });

  it("shows saved weight and reps without edit controls in read-only history", () => {
    render(
      <WorkoutChecklist
        exercises={[exercise("squat", "Squat", ["Completed"])]}
        readOnly
      />
    );

    expect(screen.getByText("50 kg · 8 reps")).toBeVisible();
    expect(screen.queryByTestId("set-inline-editor")).not.toBeInTheDocument();
    expect(
      screen.getByRole("checkbox", { name: "Complete Squat set 1" })
    ).toBeDisabled();
  });

  it("propagates a set selection across exercises", async () => {
    const user = userEvent.setup();
    const onSelectSet = vi.fn();
    render(<WorkoutChecklist exercises={[exercise("squat", "Squat", ["Pending", "Pending"]), exercise("row", "Row", ["Completed", "Pending"])]} onSelectSet={onSelectSet} />);

    await user.click(screen.getByRole("button", { name: "Row" }));
    expect(onSelectSet).toHaveBeenLastCalledWith("row-set-2");

    const selectedRow = screen.getByTestId("set-row-2");
    await user.click(within(selectedRow).getByRole("button", { name: /Set 2 Reps Target 7-10/ }));
    expect(onSelectSet).toHaveBeenLastCalledWith("row-set-2");

    await user.click(within(screen.getByTestId("set-row-1")).getByRole("button", { name: /Set 1 Reps Target 7-10/ }));
    expect(onSelectSet).toHaveBeenLastCalledWith("row-set-1");
  });

  it("falls back to the current set when the selected exercise disappears", async () => {
    const user = userEvent.setup();
    const onSelectSet = vi.fn();
    const initial = [exercise("squat", "Squat", ["Pending"]), exercise("row", "Row", ["Pending", "Pending"])] satisfies ChecklistExercise[];
    const { rerender } = render(<WorkoutChecklist exercises={initial} onSelectSet={onSelectSet} />);

    await user.click(screen.getByRole("button", { name: "Row" }));
    expect(onSelectSet).toHaveBeenLastCalledWith("row-set-1");

    rerender(<WorkoutChecklist exercises={[exercise("squat", "Squat", ["Pending"])]} onSelectSet={onSelectSet} />);
    expect(screen.getByRole("button", { name: "Squat" })).toHaveAttribute("aria-pressed", "true");
  });

  it("does not enable completion without a completion handler", () => {
    render(<WorkoutChecklist exercises={[exercise("squat", "Squat", ["Pending"])]} />);

    expect(screen.getByRole("checkbox", { name: "Complete Squat set 1" })).toBeDisabled();
  });

  it("completes from the keyboard and focuses the next set", async () => {
    const user = userEvent.setup();
    const onCompleteSet = vi.fn(async () => true);
    render(<WorkoutChecklist exercises={[exercise("squat", "Squat", ["Pending", "Pending"])]} onCompleteSet={onCompleteSet} />);

    const firstRow = screen.getByTestId("set-row-1");
    expect(within(firstRow).getByRole("checkbox", { name: "Complete Squat set 1" })).toBeEnabled();
    await user.click(within(firstRow).getByRole("button", { name: /Set 1 Reps/ }));
    const weight = screen.getByLabelText("Weight");
    await user.type(weight, "50");
    await user.keyboard("{Enter}");
    await user.type(screen.getByLabelText("Reps"), "8");
    await user.keyboard("{Enter}");

    expect(onCompleteSet).toHaveBeenCalledWith("squat-set-1", { externalLoadKg: 50, actualReps: 8, rpe: null });
    expect(screen.getByTestId("set-row-2")).toHaveAttribute("data-selected", "true");
    expect(screen.getByLabelText("Weight")).toHaveFocus();
  });

  it("opens a set on the first tick and completes it, with the values on screen, on the second", async () => {
    const user = userEvent.setup();
    const onCompleteSet = vi.fn(async () => true);
    render(<WorkoutChecklist exercises={[exercise("squat", "Squat", ["Pending", "Pending"])]} prior={{ externalLoadKg: 50, actualReps: 8, actualSeconds: null, rpe: 7 }} onCompleteSet={onCompleteSet} />);
    const second = within(screen.getByTestId("set-row-2"));
    const tick = () => user.click(second.getByRole("checkbox", { name: "Complete Squat set 2" }));

    await user.click(second.getByRole("button", { name: /Set 2 Reps/ }));
    await user.clear(second.getByLabelText("Reps"));
    await user.type(second.getByLabelText("Reps"), "9");
    await user.click(within(screen.getByTestId("set-row-1")).getByRole("button", { name: /Set 1 Reps/ }));

    await tick();
    expect(onCompleteSet).not.toHaveBeenCalled();
    expect(screen.getByTestId("set-row-2")).toHaveAttribute("data-selected", "true");
    expect(second.getByLabelText("Weight")).toHaveValue("50");
    expect(second.getByLabelText("Reps")).toHaveValue(9);
    await vi.waitFor(() => expect(second.getByLabelText("Weight")).toHaveFocus());

    await tick();
    expect(onCompleteSet).toHaveBeenCalledExactlyOnceWith("squat-set-2", { externalLoadKg: 50, actualReps: 9, rpe: 7 });
  });

  it("stays on the set when completion is cancelled", async () => {
    const user = userEvent.setup();
    const onCompleteSet = vi.fn(async () => false);
    render(<WorkoutChecklist exercises={[exercise("squat", "Squat", ["Pending", "Pending"])]} onCompleteSet={onCompleteSet} />);

    await user.type(screen.getByLabelText("Reps"), "8");
    await user.keyboard("{Enter}");

    expect(screen.getByTestId("set-row-1")).toHaveAttribute("data-selected", "true");
    expect(screen.getByTestId("set-row-2")).not.toHaveAttribute("data-selected");
  });

  it("comes back to a set that could not be saved, with its values", async () => {
    const user = userEvent.setup();
    let fail: (saved: boolean) => void;
    const onCompleteSet = vi.fn(() => new Promise<boolean>((resolve) => { fail = resolve; }));
    render(<WorkoutChecklist exercises={[exercise("squat", "Squat", ["Pending", "Pending"])]} onCompleteSet={onCompleteSet} />);

    await user.type(screen.getByLabelText("Reps"), "8");
    await user.keyboard("{Enter}");
    // Moves on during the tap, so a phone keeps its keyboard open.
    expect(screen.getByTestId("set-row-2")).toHaveAttribute("data-selected", "true");

    await act(async () => fail(false));
    expect(screen.getByTestId("set-row-1")).toHaveAttribute("data-selected", "true");
    expect(screen.getByLabelText("Reps")).toHaveValue(8);

    await user.click(screen.getByRole("checkbox", { name: "Complete Squat set 1" }));
    expect(onCompleteSet).toHaveBeenCalledTimes(2);
  });

  it("uncompletes a checked set", async () => {
    const user = userEvent.setup();
    const onUncompleteSet = vi.fn();
    render(<WorkoutChecklist exercises={[exercise("squat", "Squat", ["Completed", "Pending"])]} onUncompleteSet={onUncompleteSet} />);

    const checkbox = screen.getByRole("checkbox", { name: "Complete Squat set 1" });
    expect(checkbox).toBeEnabled();
    await user.click(checkbox);

    expect(onUncompleteSet).toHaveBeenCalledWith("squat-set-1");
  });

  it("keeps a completed set open beside the selected one while its edit is refused", async () => {
    const user = userEvent.setup();
    const onSaveSet = vi.fn(async () => true);
    render(<WorkoutChecklist exercises={[exercise("squat", "Squat", ["Completed", "Pending"])]} onSaveSet={onSaveSet} />);
    const first = within(screen.getByTestId("set-row-1"));

    await user.click(first.getByRole("button", { name: /Set 1 Reps/ }));
    await user.clear(first.getByLabelText("Weight"));
    await user.click(within(screen.getByTestId("set-row-2")).getByRole("button", { name: /Set 2 Reps/ }));
    expect(screen.getByTestId("set-row-2")).toHaveAttribute("data-selected", "true");
    expect(first.getByLabelText("Weight")).toHaveValue("");
    expect(first.getByLabelText("Weight")).toHaveAccessibleDescription(/^Enter a weight/);

    await user.click(first.getByLabelText("Weight"));
    expect(screen.getByTestId("set-row-1")).toHaveAttribute("data-selected", "true");
    await user.keyboard("52,5");
    await user.tab();
    expect(onSaveSet).toHaveBeenCalledExactlyOnceWith("squat-set-1", { externalLoadKg: 52.5, actualReps: 8, rpe: null });
  });
});

describe("WorkoutChecklist in another language", () => {
  const exercises = [
    exercise("squat", "Squat", ["Completed", "Completed"]),
    exercise("row", "Row", ["Skipped"]),
    exercise("press", "Press", ["Pending", "Pending"]),
  ];
  const tile = (name: string) => screen.getByRole("button", { name });

  it("has no text outside the messages", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<WorkoutChecklist exercises={exercises} />, { wrapper: Marked });
    const none = () => expect(untranslatedText(["Squat", "Row", "Press"])).toEqual([]);
    none();
    await user.click(tile("⟦Squat (complete)⟧"));
    none();
    await user.click(tile("⟦Row (skipped)⟧"));
    none();
    rerender(<WorkoutChecklist exercises={[]} />);
    none();
  });

  it("counts the sets", async () => {
    const user = userEvent.setup();
    render(<WorkoutChecklist exercises={exercises} />, { wrapper: Portuguese });
    expect(screen.getByText("Série 1 de 2")).toBeVisible();
    await user.click(tile("Squat (concluído)"));
    expect(screen.getByText("2 de 2 séries concluídas")).toBeVisible();
    await user.click(tile("Row (saltado)"));
    expect(screen.getByText("Todas as séries foram saltadas")).toBeVisible();
  });
});
