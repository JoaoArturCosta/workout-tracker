import { act, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { LocaleScope } from "@/components/locale-provider";
import type { Locale } from "@/lib/i18n/locale";
import { Marked, Portuguese, render, untranslatedText } from "@/test/locale";

import { SetChecklistRow, type SetChecklistResult } from "./set-checklist-row";

const baseProps = {
  setId: "set-1",
  exerciseName: "Squat",
  setNumber: 1,
  mode: "Reps" as const,
  status: "Pending" as const,
  current: true,
  repsMin: 7,
  repsMax: 10,
};

const inPortuguese: typeof render = (ui) => render(ui, { wrapper: Portuguese });

describe("SetChecklistRow", () => {
  it("completes a set from its checkbox", async () => {
    const user = userEvent.setup();
    const onComplete = vi.fn(async () => true);

    render(<SetChecklistRow {...baseProps} selected actualReps={8} onComplete={onComplete} />);

    const checkbox = screen.getByRole("checkbox", { name: "Complete Squat set 1" });
    expect(checkbox).toBeEnabled();
    expect(screen.getByText("Target 7-10")).toBeInTheDocument();

    await user.click(checkbox);

    expect(onComplete).toHaveBeenCalledWith({ externalLoadKg: 0, actualReps: 8, rpe: null });
  });

  it("allows completion to be retried after confirmation is cancelled", async () => {
    const user = userEvent.setup();
    const onComplete = vi.fn(async () => false);
    render(<SetChecklistRow {...baseProps} selected actualReps={8} onComplete={onComplete} />);

    const checkbox = screen.getByRole("checkbox", { name: "Complete Squat set 1" });
    await user.click(checkbox);
    await user.click(checkbox);

    expect(onComplete).toHaveBeenCalledTimes(2);
  });

  it("toggles a completed set back to pending", async () => {
    const user = userEvent.setup();
    const onUncomplete = vi.fn();
    render(<SetChecklistRow {...baseProps} status="Completed" current={false} onUncomplete={onUncomplete} />);

    const checkbox = screen.getByRole("checkbox", { name: "Complete Squat set 1" });
    expect(checkbox).toBeEnabled();
    await user.click(checkbox);

    expect(onUncomplete).toHaveBeenCalledOnce();
  });

  it("keeps skipped sets disabled", () => {
    render(<SetChecklistRow {...baseProps} status="Skipped" current onComplete={vi.fn()} onUncomplete={vi.fn()} />);

    expect(screen.getByRole("checkbox", { name: "Complete Squat set 1" })).toBeDisabled();
  });

  it("shows the editor for a selected skipped set", () => {
    render(<SetChecklistRow {...baseProps} status="Skipped" current={false} selected onSave={vi.fn()} />);

    expect(screen.getByTestId("set-inline-editor")).toBeInTheDocument();
  });

  it("moves through the inputs and completes from the keyboard", async () => {
    const user = userEvent.setup();
    const onComplete = vi.fn(async () => true);

    render(<SetChecklistRow {...baseProps} selected onComplete={onComplete} />);

    expect(screen.getByTestId("set-inline-editor")).toBeInTheDocument();
    expect(screen.getByLabelText("Weight")).toHaveValue("0");
    expect(screen.getByLabelText("Weight")).toHaveAttribute("id", "set-set-1-external-load");
    expect(screen.getByLabelText("Reps")).toHaveValue(null);
    expect(screen.getByLabelText("RPE")).toHaveValue(null);
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Clear" })).not.toBeInTheDocument();

    const weight = screen.getByLabelText("Weight");
    const reps = screen.getByLabelText("Reps");
    await user.type(weight, "50");
    await user.keyboard("{Enter}");
    expect(reps).toHaveFocus();
    await user.type(reps, "8");
    await user.keyboard("{Enter}");

    expect(onComplete).toHaveBeenCalledOnce();
    expect(onComplete).toHaveBeenCalledWith({ externalLoadKg: 50, actualReps: 8, rpe: null });
    expect(reps).not.toHaveFocus();
  });

  it("does not mark values outside the target as errors", () => {
    render(<SetChecklistRow {...baseProps} selected actualReps={6} onSave={vi.fn()} />);

    const reps = screen.getByLabelText("Reps");
    expect(screen.queryByText("Outside target")).not.toBeInTheDocument();
    expect(reps).not.toHaveAttribute("aria-invalid");
    expect(reps.parentElement).not.toHaveAttribute("data-invalid");
  });

  it("prefills an unsaved set from prior values without saving on blur", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn(async () => true);

    render(<SetChecklistRow {...baseProps} selected externalLoadKg={0} onSave={onSave} prior={{ externalLoadKg: 50, actualReps: 8, actualSeconds: null, rpe: 8 }} />);

    expect(screen.getByLabelText("Weight")).toHaveValue("50");
    expect(screen.getByLabelText("Reps")).toHaveValue(8);
    expect(screen.getByLabelText("RPE")).toHaveValue(8);

    await user.click(screen.getByLabelText("Weight"));
    await user.tab();
    expect(onSave).not.toHaveBeenCalled();

    await user.clear(screen.getByLabelText("Reps"));
    await user.type(screen.getByLabelText("Reps"), "9");
    await user.tab();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("keeps typed values when prior values arrive later", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn(async () => true);
    const { rerender } = render(<SetChecklistRow {...baseProps} selected onSave={onSave} />);

    await user.type(screen.getByLabelText("Weight"), "40");
    await user.type(screen.getByLabelText("Reps"), "6");
    rerender(<SetChecklistRow {...baseProps} selected onSave={onSave} prior={{ externalLoadKg: 50, actualReps: 8, actualSeconds: null, rpe: null }} />);

    expect(screen.getByLabelText("Weight")).toHaveValue("40");
    expect(screen.getByLabelText("Reps")).toHaveValue(6);
  });

  it("keeps a completed result ahead of prior values", () => {
    render(<SetChecklistRow {...baseProps} status="Completed" current={false} selected externalLoadKg={60} actualReps={9} onSave={vi.fn()} prior={{ externalLoadKg: 50, actualReps: 8, actualSeconds: null, rpe: 8 }} />);

    expect(screen.getByLabelText("Weight")).toHaveValue("60");
    expect(screen.getByLabelText("Reps")).toHaveValue(9);
  });

  it("saves an edited result once, on leaving the field", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn(async () => true);
    render(<SetChecklistRow {...baseProps} status="Completed" current={false} selected actualReps={8} onSave={onSave} />);

    await user.clear(screen.getByLabelText("Reps"));
    await user.type(screen.getByLabelText("Reps"), "9");
    await user.keyboard("{Enter}");
    await user.click(screen.getByLabelText("RPE"));
    await user.tab();

    expect(onSave).toHaveBeenCalledOnce();
    expect(onSave).toHaveBeenCalledWith({ externalLoadKg: 0, actualReps: 9, rpe: null });
  });

  it("can save the same value again after a failure", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn(async () => false);
    render(<SetChecklistRow {...baseProps} status="Completed" current={false} selected actualReps={8} onSave={onSave} />);

    const reps = screen.getByLabelText("Reps");
    await user.clear(reps);
    await user.type(reps, "9");
    await user.tab();
    expect(reps).toHaveValue(9);

    // Leaving any field of the row tries again.
    await user.click(reps);
    expect(onSave).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["Reps", { mode: "Reps", prior: { externalLoadKg: 50, actualReps: 8, actualSeconds: null, rpe: 7 } }, "9", 9, "0", 90],
    ["Seconds", { mode: "Duration", prior: { externalLoadKg: 0, actualReps: null, actualSeconds: 30, rpe: 7 } }, "4", 4, "5", 45],
    ["RPE", { mode: "Reps", prior: { externalLoadKg: 50, actualReps: 8, actualSeconds: null, rpe: 7 } }, "1", 1, "0", 10],
  ])("replaces prefilled %s by typing, until something is typed", async (label, props, first, replaced, second, extended) => {
    const user = userEvent.setup();
    const { rerender } = render(<SetChecklistRow {...baseProps} mode={props.mode} selected />);
    const input = screen.getByLabelText(label);

    // Focus, prior values that arrive late, and another press.
    await user.click(input);
    rerender(<SetChecklistRow {...baseProps} {...props} selected />);
    await user.keyboard(first);
    expect(input).toHaveValue(replaced);
    await user.clear(input);
    rerender(<SetChecklistRow key="again" {...baseProps} {...props} selected />);
    const again = screen.getByLabelText(label);
    await user.click(again);
    await user.click(again);
    await user.keyboard(first);
    expect(again).toHaveValue(replaced);

    await user.click(again);
    await user.keyboard(second);
    expect(again).toHaveValue(extended);
  });

  it("completes once when ticked again while it saves", async () => {
    const user = userEvent.setup();
    const onComplete = vi.fn(() => new Promise<boolean>(() => {}));
    render(<SetChecklistRow {...baseProps} selected actualReps={8} onComplete={onComplete} />);

    await user.click(screen.getByRole("checkbox", { name: "Complete Squat set 1" }));
    await user.click(screen.getByRole("checkbox", { name: "Complete Squat set 1" }));

    expect(onComplete).toHaveBeenCalledOnce();
  });

  it("saves once when another field is left while it saves", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn(() => new Promise<boolean>(() => {}));
    render(<SetChecklistRow {...baseProps} status="Completed" current={false} selected actualReps={8} onSave={onSave} />);

    await user.clear(screen.getByLabelText("Reps"));
    await user.type(screen.getByLabelText("Reps"), "9");
    await user.tab();
    expect(screen.getByLabelText("RPE")).toHaveFocus();
    await user.tab();

    expect(onSave).toHaveBeenCalledOnce();
  });

  it("still saves on leaving after a press on the checkbox was released elsewhere", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn(async () => true);
    render(<><SetChecklistRow {...baseProps} status="Completed" current={false} selected actualReps={8} onSave={onSave} onUncomplete={vi.fn()} /><button>Below</button></>);

    await user.pointer([
      { keys: "[MouseLeft>]", target: screen.getByRole("checkbox", { name: "Complete Squat set 1" }) },
      { keys: "[/MouseLeft]", target: screen.getByText("Below") },
    ]);
    await user.click(screen.getByLabelText("Weight"));
    await user.keyboard("80");
    await user.tab();

    expect(onSave).toHaveBeenCalledExactlyOnceWith({ externalLoadKg: 80, actualReps: 8, rpe: null });
  });

  it("does not save an edit first when a tap on the checkbox reopens the set", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn(async () => true);
    const onUncomplete = vi.fn();
    render(<SetChecklistRow {...baseProps} status="Completed" current={false} selected actualReps={8} onSave={onSave} onUncomplete={onUncomplete} />);
    const weight = screen.getByLabelText("Weight");
    const checkbox = screen.getByRole("checkbox", { name: "Complete Squat set 1" });
    await user.click(weight);
    await user.keyboard("80");

    // A tap ends before its mouse events, which take the focus, begin.
    fireEvent.pointerDown(checkbox);
    fireEvent.pointerUp(checkbox);
    await act(() => new Promise((resolve) => setTimeout(resolve, 5)));
    fireEvent.mouseDown(checkbox);
    act(() => weight.blur());
    fireEvent.mouseUp(checkbox);
    fireEvent.click(checkbox);

    expect(onUncomplete).toHaveBeenCalledOnce();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("keeps and saves what is typed while an earlier value saves", async () => {
    const user = userEvent.setup();
    const pending: Array<(saved: boolean) => void> = [];
    const onSave = vi.fn<(result: SetChecklistResult) => Promise<boolean>>(() => new Promise<boolean>((resolve) => pending.push(resolve)));
    render(<SetChecklistRow {...baseProps} status="Completed" current={false} selected actualReps={8} onSave={onSave} />);

    const reps = screen.getByLabelText("Reps");
    await user.clear(reps);
    await user.type(reps, "9");
    await user.tab();
    await user.clear(reps);
    await user.type(reps, "10");
    await act(async () => pending[0](true));
    expect(reps).toHaveValue(10);

    await user.tab();
    expect(onSave).toHaveBeenLastCalledWith({ externalLoadKg: 0, actualReps: 10, rpe: null });
  });

  it("keeps non-current rows editable only when selected", () => {
    const onSave = vi.fn(async () => true);
    const { rerender } = render(<SetChecklistRow {...baseProps} current={false} />);
    expect(screen.queryByTestId("set-inline-editor")).not.toBeInTheDocument();
    expect(screen.getByText("Waiting")).toBeInTheDocument();

    rerender(<SetChecklistRow {...baseProps} current={false} selected onSave={onSave} />);
    expect(screen.getByTestId("set-inline-editor")).toBeInTheDocument();

    rerender(<SetChecklistRow {...baseProps} readOnly />);
    expect(screen.queryByTestId("set-inline-editor")).not.toBeInTheDocument();
    expect(screen.getByText("Current")).toBeInTheDocument();
  });

  it("completes a selected non-current pending row", async () => {
    const user = userEvent.setup();
    const onComplete = vi.fn(async () => true);

    render(<SetChecklistRow {...baseProps} current={false} selected onComplete={onComplete} />);

    await user.type(screen.getByLabelText("Reps"), "8");
    await user.keyboard("{Enter}");

    expect(onComplete).toHaveBeenCalledWith({ externalLoadKg: 0, actualReps: 8, rpe: null });
  });

  it("completes a timed set with the typed load, seconds and RPE", async () => {
    const user = userEvent.setup();
    const onComplete = vi.fn(async () => true);
    render(<SetChecklistRow {...baseProps} mode="Duration" targetSeconds={60} selected prior={{ externalLoadKg: 10, actualReps: null, actualSeconds: 30, rpe: 7 }} onComplete={onComplete} />);
    expect(screen.getByLabelText("Seconds")).toHaveValue(30);

    await user.click(screen.getByLabelText("Weight"));
    await user.keyboard("12,25");
    await user.click(screen.getByLabelText("Seconds"));
    await user.keyboard("45");
    await user.click(screen.getByLabelText("RPE"));
    await user.keyboard("9");
    await user.click(screen.getByRole("checkbox", { name: "Complete Squat set 1" }));

    expect(onComplete).toHaveBeenCalledExactlyOnceWith({ externalLoadKg: 12.25, actualSeconds: 45, rpe: 9 });
  });

  it.each([
    ["Weight", "12,25", { externalLoadKg: 12.25, actualSeconds: 30, rpe: 7 }],
    ["Seconds", "45", { externalLoadKg: 10, actualSeconds: 45, rpe: 7 }],
    ["RPE", "9", { externalLoadKg: 10, actualSeconds: 30, rpe: 9 }],
  ])("saves the %s typed in a completed timed set, and keeps the rest", async (label, text, saved) => {
    const user = userEvent.setup();
    const onSave = vi.fn(async () => true);
    render(<SetChecklistRow {...baseProps} mode="Duration" targetSeconds={60} status="Completed" current={false} selected externalLoadKg={10} actualSeconds={30} rpe={7} onSave={onSave} />);

    await user.click(screen.getByLabelText(label));
    await user.keyboard(text);
    await user.tab();

    expect(onSave).toHaveBeenCalledExactlyOnceWith(saved);
  });

  it("completes a reps set with the RPE typed over the prior one", async () => {
    const user = userEvent.setup();
    const onComplete = vi.fn(async () => true);
    render(<SetChecklistRow {...baseProps} selected prior={{ externalLoadKg: 50, actualReps: 8, actualSeconds: null, rpe: 7 }} onComplete={onComplete} />);

    await user.click(screen.getByLabelText("RPE"));
    await user.keyboard("9");
    await user.click(screen.getByRole("checkbox", { name: "Complete Squat set 1" }));

    expect(onComplete).toHaveBeenCalledExactlyOnceWith({ externalLoadKg: 50, actualReps: 8, rpe: 9 });
  });

  it("saves the RPE typed over the stored one of a completed reps set", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn(async () => true);
    render(<SetChecklistRow {...baseProps} status="Completed" current={false} selected externalLoadKg={60} actualReps={8} rpe={7} onSave={onSave} />);

    await user.click(screen.getByLabelText("RPE"));
    await user.keyboard("9");
    await user.tab();

    expect(onSave).toHaveBeenCalledExactlyOnceWith({ externalLoadKg: 60, actualReps: 8, rpe: 9 });
  });

  it("disables inline controls without disabling the summary state", () => {
    render(<SetChecklistRow {...baseProps} selected disabled />);

    expect(screen.getByLabelText("Weight")).toBeDisabled();
    expect(screen.getByLabelText("Reps")).toBeDisabled();
    expect(screen.getByLabelText("RPE")).toBeDisabled();
    expect(screen.getByRole("checkbox", { name: "Complete Squat set 1" })).toBeDisabled();
  });

  it("offers skip set from the leading options menu", async () => {
    const user = userEvent.setup();
    const onSkip = vi.fn();

    render(<SetChecklistRow {...baseProps} onSkip={onSkip} />);

    await user.click(screen.getByRole("button", { name: "Squat set 1 options" }));
    await user.click(screen.getByRole("menuitem", { name: "Skip set" }));

    expect(onSkip).toHaveBeenCalledOnce();
  });

  it("selects completed rows and exposes their editable result", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();

    render(<SetChecklistRow {...baseProps} status="Completed" current={false} selected onSelect={onSelect} onSave={vi.fn()} />);

    const row = screen.getByTestId("set-row-1");
    const content = within(row).getByRole("button", { name: /Set 1 Reps Target 7-10/ });
    expect(content).toHaveAttribute("aria-pressed", "true");
    expect(row).toHaveClass("ring-2");
    expect(screen.getByTestId("set-inline-editor")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Complete Squat set 1" })).toBeDisabled();

    await user.click(content);

    expect(onSelect).toHaveBeenCalledOnce();
  });

  it("does not select the row when using its controls", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const onComplete = vi.fn(async () => true);
    const onUncomplete = vi.fn();
    const checkbox = () => screen.getByRole("checkbox", { name: "Complete Squat set 1" });

    const { rerender } = render(<SetChecklistRow {...baseProps} selected prior={{ externalLoadKg: 50, actualReps: 8, actualSeconds: null, rpe: null }} onSelect={onSelect} onComplete={onComplete} />);
    await user.click(checkbox());
    expect(onComplete).toHaveBeenCalledOnce();

    rerender(<SetChecklistRow {...baseProps} status="Completed" current={false} externalLoadKg={50} actualReps={8} onSelect={onSelect} onUncomplete={onUncomplete} />);
    await user.click(checkbox());
    expect(onUncomplete).toHaveBeenCalledOnce();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("keeps every pending checkbox enabled and locks non-current skip menus", () => {
    const { rerender } = render(<SetChecklistRow {...baseProps} onComplete={vi.fn()} onSkip={vi.fn()} />);

    expect(screen.getByRole("checkbox", { name: "Complete Squat set 1" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Squat set 1 options" })).toBeEnabled();

    rerender(<SetChecklistRow {...baseProps} current={false} onComplete={vi.fn()} onSkip={vi.fn()} />);
    expect(screen.getByRole("checkbox", { name: "Complete Squat set 1" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Squat set 1 options" })).toBeDisabled();
  });

  it("focuses Weight when the row is clicked", async () => {
    const user = userEvent.setup();
    render(<SetChecklistRow {...baseProps} selected onSelect={vi.fn()} />);

    await user.click(within(screen.getByTestId("set-row-1")).getByRole("button", { name: /Set 1 Reps/ }));

    expect(screen.getByLabelText("Weight")).toHaveFocus();
  });

  describe("the load", () => {
    const completed = { ...baseProps, status: "Completed" as const, current: false, selected: true, actualReps: 8 };
    const prior = { externalLoadKg: 50, actualReps: 8, actualSeconds: null, rpe: null };
    const checkbox = () => screen.getByRole("checkbox", { name: "Complete Squat set 1" });

    it("is sent as typed with a point", async () => {
      const user = userEvent.setup();
      const onComplete = vi.fn(async () => true);
      render(<SetChecklistRow {...baseProps} selected actualReps={8} onComplete={onComplete} />);

      await user.clear(screen.getByLabelText("Weight"));
      await user.type(screen.getByLabelText("Weight"), "78.5");
      await user.click(checkbox());

      expect(onComplete).toHaveBeenCalledWith({ externalLoadKg: 78.5, actualReps: 8, rpe: null });
    });

    it("keeps three stored decimals when only the reps change", async () => {
      const user = userEvent.setup();
      const onSave = vi.fn(async () => true);
      render(<SetChecklistRow {...completed} externalLoadKg={61.235} onSave={onSave} />);

      await user.clear(screen.getByLabelText("Reps"));
      await user.type(screen.getByLabelText("Reps"), "9");
      await user.tab();

      expect(onSave).toHaveBeenCalledExactlyOnceWith({ externalLoadKg: 61.235, actualReps: 9, rpe: null });
    });

    it("is the prior one when the set is completed without typing", async () => {
      const user = userEvent.setup();
      const onComplete = vi.fn(async () => true);
      render(<SetChecklistRow {...baseProps} selected prior={{ ...prior, externalLoadKg: 61.235 }} onComplete={onComplete} />);

      await user.click(checkbox());

      expect(onComplete).toHaveBeenCalledWith({ externalLoadKg: 61.235, actualReps: 8, rpe: null });
    });

    it("is never sent when cleared", async () => {
      const user = userEvent.setup();
      const onComplete = vi.fn(async () => true);
      const onSave = vi.fn(async () => true);
      const { rerender } = render(<SetChecklistRow {...baseProps} selected actualReps={8} onComplete={onComplete} />);

      await user.clear(screen.getByLabelText("Weight"));
      await user.click(checkbox());
      expect(onComplete).not.toHaveBeenCalled();

      rerender(<SetChecklistRow {...completed} externalLoadKg={60} onSave={onSave} />);
      await user.click(screen.getByLabelText("Weight"));
      await user.tab();
      expect(onSave).not.toHaveBeenCalled();
    });

    it("keeps what is typed when the server answers with another one", async () => {
      const user = userEvent.setup();
      const onSave = vi.fn(async () => true);
      const { rerender } = render(<SetChecklistRow {...completed} externalLoadKg={60} onSave={onSave} />);

      await user.clear(screen.getByLabelText("Weight"));
      await user.type(screen.getByLabelText("Weight"), "72");
      rerender(<SetChecklistRow {...completed} externalLoadKg={70} onSave={onSave} />);
      await user.tab();

      expect(onSave).toHaveBeenCalledExactlyOnceWith({ externalLoadKg: 72, actualReps: 8, rpe: null });
    });

    it("is the prior one when it arrives after the reps were typed", async () => {
      const user = userEvent.setup();
      const onComplete = vi.fn(async () => true);
      const { rerender } = render(<SetChecklistRow {...baseProps} selected onComplete={onComplete} />);

      await user.type(screen.getByLabelText("Reps"), "9");
      rerender(<SetChecklistRow {...baseProps} selected prior={prior} onComplete={onComplete} />);
      await user.click(checkbox());

      expect(onComplete).toHaveBeenCalledWith({ externalLoadKg: 50, actualReps: 9, rpe: null });
    });

    it("is the server's when control returns while the reps are being edited", async () => {
      const user = userEvent.setup();
      const onSave = vi.fn(async () => true);
      const { rerender } = render(<SetChecklistRow {...completed} externalLoadKg={60} onSave={onSave} />);

      await user.clear(screen.getByLabelText("Reps"));
      await user.type(screen.getByLabelText("Reps"), "9");
      // Another device takes control and saves 70 kg.
      rerender(<SetChecklistRow {...completed} externalLoadKg={60} readOnly onSave={onSave} />);
      rerender(<SetChecklistRow {...completed} externalLoadKg={70} readOnly onSave={onSave} />);
      rerender(<SetChecklistRow {...completed} externalLoadKg={70} onSave={onSave} />);
      await user.click(screen.getByLabelText("Reps"));
      await user.tab();

      expect(onSave).toHaveBeenCalledExactlyOnceWith({ externalLoadKg: 70, actualReps: 9, rpe: null });
    });

    it("leaves untouched reps and RPE to the server too", async () => {
      const user = userEvent.setup();
      const onSave = vi.fn(async () => true);
      const { rerender } = render(<SetChecklistRow {...completed} externalLoadKg={60} rpe={7} onSave={onSave} />);

      await user.clear(screen.getByLabelText("Weight"));
      await user.type(screen.getByLabelText("Weight"), "72");
      rerender(<SetChecklistRow {...completed} externalLoadKg={70} actualReps={11} rpe={9} onSave={onSave} />);
      await user.tab();

      expect(onSave).toHaveBeenCalledExactlyOnceWith({ externalLoadKg: 72, actualReps: 11, rpe: 9 });
    });

    it.each([
      ["78,5", "English", render, "Weight", "Complete Squat set 1"],
      ["78,5", "Portuguese", inPortuguese, "Peso", "Concluir a série 1 de Squat"],
      ["78.5", "Portuguese", inPortuguese, "Peso", "Concluir a série 1 de Squat"],
    ])("typed as %s in %s is 78.5", async (text, _language, show, label, name) => {
      const user = userEvent.setup();
      const onComplete = vi.fn(async () => true);
      show(<SetChecklistRow {...baseProps} selected actualReps={8} onComplete={onComplete} />);

      await user.click(screen.getByLabelText(label));
      await user.keyboard(text);
      expect(screen.getByLabelText(label)).toHaveValue(text);
      await user.click(screen.getByRole("checkbox", { name }));

      expect(onComplete).toHaveBeenCalledWith({ externalLoadKg: 78.5, actualReps: 8, rpe: null });
    });

    it.each([
      ["English", render, "Weight", "78.5"],
      ["Portuguese", inPortuguese, "Peso", "78,5"],
    ])("is written the way %s writes it", (_language, show, label, text) => {
      show(<SetChecklistRow {...completed} externalLoadKg={78.5} onSave={vi.fn()} />);

      expect(screen.getByLabelText(label)).toHaveValue(text);
      expect(screen.getByText(`${text} kg · 8 reps`)).toBeInTheDocument();
    });

    it("shows three stored decimals and sends them back unchanged", async () => {
      const user = userEvent.setup();
      const onSave = vi.fn(async () => true);
      inPortuguese(<SetChecklistRow {...completed} externalLoadKg={61.235} onSave={onSave} />);

      expect(screen.getByLabelText("Peso")).toHaveValue("61,235");
      await user.click(screen.getByLabelText("Peso"));
      await user.clear(screen.getByLabelText("Repetições"));
      await user.type(screen.getByLabelText("Repetições"), "9");
      await user.tab();

      expect(onSave).toHaveBeenCalledExactlyOnceWith({ externalLoadKg: 61.235, actualReps: 9, rpe: null });
    });

    it.each(["1.000,5", "61,235", "abc", "1000,5", "1000,01", "-5"])("is refused when typed as %s", async (text) => {
      const user = userEvent.setup();
      const onComplete = vi.fn(async () => true);
      render(<SetChecklistRow {...baseProps} selected actualReps={8} onComplete={onComplete} />);

      await user.click(screen.getByLabelText("Weight"));
      await user.keyboard(text);
      expect(screen.getByLabelText("Weight")).toHaveValue(text);
      await user.click(checkbox());

      expect(onComplete).not.toHaveBeenCalled();
    });

    it("can be 1000", async () => {
      const user = userEvent.setup();
      const onComplete = vi.fn(async () => true);
      render(<SetChecklistRow {...baseProps} selected actualReps={8} onComplete={onComplete} />);

      await user.click(screen.getByLabelText("Weight"));
      await user.keyboard("1000");
      await user.click(checkbox());

      expect(onComplete).toHaveBeenCalledExactlyOnceWith({ externalLoadKg: 1000, actualReps: 8, rpe: null });
    });

    it("keeps what is typed, and rewrites the rest, when the language changes", async () => {
      const user = userEvent.setup();
      const inLocale = (locale: Locale) => (
        <LocaleScope locale={locale} adopt={() => {}}>
          <SetChecklistRow {...completed} externalLoadKg={60.5} onSave={vi.fn()} />
        </LocaleScope>
      );
      const { rerender } = render(inLocale("en"));
      expect(screen.getByLabelText("Weight")).toHaveValue("60.5");
      rerender(inLocale("pt-PT"));
      expect(screen.getByLabelText("Peso")).toHaveValue("60,5");

      await user.click(screen.getByLabelText("Peso"));
      await user.keyboard("78,5");
      rerender(inLocale("en"));
      expect(screen.getByLabelText("Weight")).toHaveValue("78,5");
    });

    it("is replaced by typing, also when the prior one arrives in between", async () => {
      const user = userEvent.setup();
      const { rerender } = render(<SetChecklistRow {...baseProps} selected />);
      const weight = screen.getByLabelText<HTMLInputElement>("Weight");

      await user.click(weight);
      expect(weight.value.slice(weight.selectionStart!, weight.selectionEnd!)).toBe("0");
      rerender(<SetChecklistRow {...baseProps} selected prior={prior} />);
      expect(weight.value.slice(weight.selectionStart!, weight.selectionEnd!)).toBe("50");
      await user.keyboard("62,5");

      expect(weight).toHaveValue("62,5");
    });

    it("is replaced by typing after another press, until something is typed", async () => {
      const user = userEvent.setup();
      render(<SetChecklistRow {...baseProps} selected prior={{ ...prior, externalLoadKg: 8 }} />);
      const weight = screen.getByLabelText<HTMLInputElement>("Weight");

      await user.click(weight);
      await user.pointer({ keys: "[MouseLeft]", target: weight, offset: 1 });
      await user.keyboard("10");
      expect(weight).toHaveValue("10");

      await user.pointer({ keys: "[MouseLeft]", target: weight, offset: 2 });
      await user.keyboard(",5");
      expect(weight).toHaveValue("10,5");
    });
  });

  describe("a refused field", () => {
    const LOAD = "Enter a weight from 0 to 1000 kg, with up to two decimals.";
    const REPS = "Enter a whole number from 1 to 100.";
    const SECONDS = "Enter a whole number from 1 to 3600.";
    const RPE = "Enter a whole number from 6 to 10, or leave it empty.";
    const completed = { ...baseProps, status: "Completed" as const, current: false, externalLoadKg: 60, actualReps: 8 };
    const checkbox = () => screen.getByRole("checkbox", { name: "Complete Squat set 1" });
    const typeOver = async (user: ReturnType<typeof userEvent.setup>, label: string, text: string) => {
      await user.clear(screen.getByLabelText(label));
      await user.type(screen.getByLabelText(label), text);
    };

    it("is explained on leaving it, not while typing, until it is right", async () => {
      const user = userEvent.setup();
      render(<SetChecklistRow {...baseProps} selected actualReps={8} onComplete={vi.fn()} />);
      const weight = screen.getByLabelText("Weight");

      await typeOver(user, "Weight", "61,235");
      expect(screen.getByLabelText("Weight")).not.toHaveAccessibleDescription();
      await user.tab();
      expect(screen.getByLabelText("Weight")).toHaveAccessibleDescription(LOAD);
      expect(weight).toHaveAttribute("aria-invalid", "true");

      await user.click(weight);
      await user.keyboard("61,2");
      expect(screen.getByLabelText("Weight")).not.toHaveAccessibleDescription();
      expect(weight).not.toHaveAttribute("aria-invalid");

      // Wrong again: wait until the field is left again.
      await user.keyboard("x");
      expect(screen.getByLabelText("Weight")).not.toHaveAccessibleDescription();
      await user.tab();
      expect(screen.getByLabelText("Weight")).toHaveAccessibleDescription(LOAD);
    });

    it.each([
      [{}, "Weight", "abc", LOAD],
      [{}, "Weight", " ", LOAD],
      [{}, "Weight", "1000,5", LOAD],
      [{}, "Reps", "101", REPS],
      [{}, "Reps", "0", REPS],
      [{}, "Reps", "8.5", REPS],
      [{ mode: "Duration", actualSeconds: 30 }, "Seconds", "3601", SECONDS],
      [{}, "RPE", "11", RPE],
      [{}, "RPE", "7.5", RPE],
    ])("%o says what %s needs, and only there", async (props, label, text, message) => {
      const user = userEvent.setup();
      const onComplete = vi.fn(async () => true);
      render(<SetChecklistRow {...baseProps} selected actualReps={8} {...props} onComplete={onComplete} />);

      await typeOver(user, label, text);
      await user.click(checkbox());

      expect(onComplete).not.toHaveBeenCalled();
      expect(screen.getByLabelText(label)).toHaveAccessibleDescription(message);
      expect(document.querySelectorAll('[aria-invalid="true"]')).toHaveLength(1);
      await vi.waitFor(() => expect(screen.getByLabelText(label)).toHaveFocus());
    });

    it("is explained in Portuguese", async () => {
      const user = userEvent.setup();
      inPortuguese(<SetChecklistRow {...baseProps} selected actualReps={8} onComplete={vi.fn()} />);

      await typeOver(user, "Peso", "abc");
      await user.tab();

      expect(screen.getByLabelText("Peso")).toHaveAccessibleDescription(
        "Escreve um peso de 0 a 1000 kg, com duas casas decimais no máximo."
      );
    });

    it("says nothing about reps the athlete only passed through", async () => {
      const user = userEvent.setup();
      render(<SetChecklistRow {...baseProps} selected onComplete={vi.fn()} />);

      await user.click(screen.getByLabelText("Reps"));
      await user.tab();
      expect(screen.getByLabelText("Reps")).not.toHaveAccessibleDescription();

      await user.click(checkbox());
      expect(screen.getByLabelText("Reps")).toHaveAccessibleDescription(REPS);
    });

    it("keeps a completed row open until it is corrected and saved", async () => {
      const user = userEvent.setup();
      const onSave = vi.fn(async () => true);
      const onSelect = vi.fn();
      const row = (selected: boolean) => <SetChecklistRow {...completed} selected={selected} onSave={onSave} onSelect={onSelect} />;
      const { rerender } = render(row(true));

      await user.clear(screen.getByLabelText("Weight"));
      await user.tab();
      rerender(row(false));
      expect(screen.getByText("60 kg · 8 reps")).toBeInTheDocument();
      expect(screen.getByLabelText("Weight")).toHaveValue("");
      expect(screen.getByLabelText("Weight")).toHaveAccessibleDescription(LOAD);
      expect(onSave).not.toHaveBeenCalled();

      // Going back to it selects it, so it stays open while the text gets right.
      onSelect.mockClear();
      await user.click(screen.getByLabelText("Weight"));
      expect(onSelect).toHaveBeenCalled();
      rerender(row(true));
      await user.keyboard("62,5");
      await user.tab();
      expect(onSave).toHaveBeenCalledExactlyOnceWith({ externalLoadKg: 62.5, actualReps: 8, rpe: null });

      rerender(row(false));
      expect(screen.queryByTestId("set-inline-editor")).not.toBeInTheDocument();
    });

    it("is explained after the click that left it, which it would move away", async () => {
      const user = userEvent.setup();
      render(<><SetChecklistRow {...completed} selected onSave={vi.fn()} /><button>Below</button></>);
      const weight = screen.getByLabelText("Weight");
      await user.clear(weight);

      await user.pointer({ keys: "[MouseLeft>]", target: screen.getByText("Below") });
      expect(weight).not.toHaveFocus();
      expect(weight).not.toHaveAccessibleDescription();

      await user.pointer({ keys: "[/MouseLeft]" });
      await vi.waitFor(() => expect(weight).toHaveAccessibleDescription(LOAD));
    });

    it("does not keep a pending or a read-only row open", async () => {
      const user = userEvent.setup();
      const { rerender } = render(<SetChecklistRow {...baseProps} selected />);
      await user.clear(screen.getByLabelText("Weight"));
      rerender(<SetChecklistRow {...baseProps} />);
      expect(screen.queryByTestId("set-inline-editor")).not.toBeInTheDocument();

      rerender(<SetChecklistRow {...completed} readOnly />);
      expect(screen.queryByTestId("set-inline-editor")).not.toBeInTheDocument();
    });
  });
});

describe("SetChecklistRow in another language", () => {
  const allowed = ["Squat", "Row"];
  it.each([
    ["current", {}],
    ["waiting", { current: false }],
    ["skipped", { status: "Skipped" }],
    ["completed", { status: "Completed", actualReps: 8, externalLoadKg: 60, rpe: 8 }],
    ["timed", { mode: "Duration", targetSeconds: 45 }],
    ["timed and completed", { mode: "Duration", status: "Completed", actualSeconds: 45 }],
  ])("has no text outside the messages when %s", (_name, props) => {
    render(<SetChecklistRow {...baseProps} {...props} selected onSelect={vi.fn()} onSkip={vi.fn()} />, { wrapper: Marked });
    expect(untranslatedText(allowed)).toEqual([]);
  });

  it("translates the skip menu", async () => {
    render(<SetChecklistRow {...baseProps} onSkip={vi.fn()} />, { wrapper: Marked });
    await userEvent.click(screen.getByRole("button", { name: /options/ }));
    expect(await screen.findByRole("menuitem")).toHaveTextContent("⟦Skip set⟧");
    expect(untranslatedText(allowed)).toEqual([]);
  });

  it("translates the mode, the status and the result", () => {
    const row = () => screen.getByTestId("set-row-1").textContent;
    const view = inPortuguese(<SetChecklistRow {...baseProps} />);
    expect(row()).toBe("Série 1RepetiçõesObjetivo 7-10Atual");
    view.rerender(<SetChecklistRow {...baseProps} mode="Duration" targetSeconds={45} current={false} />);
    expect(row()).toBe("Série 1DuraçãoObjetivo 45 sPor fazer");
    view.rerender(<SetChecklistRow {...baseProps} status="Skipped" />);
    expect(row()).toBe("Série 1RepetiçõesObjetivo 7-10Saltada");
    view.rerender(<SetChecklistRow {...baseProps} status="Completed" actualReps={8} externalLoadKg={62.5} rpe={8} />);
    expect(row()).toBe("Série 1RepetiçõesObjetivo 7-1062,5 kg · 8 reps · RPE 8");
    view.rerender(<SetChecklistRow {...baseProps} mode="Duration" status="Completed" actualSeconds={45} externalLoadKg={0} />);
    expect(row()).toBe("Série 1Duração0 kg · 45 s");
    expect(screen.getByRole("checkbox", { name: "Concluir a série 1 de Squat" })).toBeChecked();
  });

  it("keeps the English of a completed set", () => {
    const { rerender } = render(<SetChecklistRow {...baseProps} status="Completed" actualReps={8} externalLoadKg={62.5} rpe={8} />);
    expect(screen.getByText("62.5 kg · 8 reps · RPE 8")).toBeVisible();
    rerender(<SetChecklistRow {...baseProps} mode="Duration" targetSeconds={45} status="Completed" />);
    expect(screen.getByText("0 kg · — sec")).toBeVisible();
    expect(screen.getByText("Target 45s")).toBeVisible();
  });
});
