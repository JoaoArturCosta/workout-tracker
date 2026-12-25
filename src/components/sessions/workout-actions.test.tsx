import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ConfirmHost } from "@/components/ui/confirm";
import { Marked, render, untranslatedText } from "@/test/locale";
import { WorkoutActions } from "./workout-actions";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("WorkoutActions", () => {
  it("puts complete and discard in the workout options menu", async () => {
    const user = userEvent.setup();
    const onEnd = vi.fn();
    const onDiscard = vi.fn();

    render(
      <>
        <WorkoutActions onEnd={onEnd} onDiscard={onDiscard} />
        <ConfirmHost />
      </>
    );

    expect(screen.getByRole("button", { name: "Workout options" })).toBeEnabled();

    await user.click(screen.getByRole("button", { name: "Workout options" }));

    const menu = screen.getByRole("menu");
    expect(within(menu).queryByRole("menuitem", { name: "Skip set" })).not.toBeInTheDocument();
    expect(within(menu).getByRole("menuitem", { name: "Complete" })).toBeVisible();
    expect(within(menu).getByRole("menuitem", { name: "Discard" })).toHaveAttribute("data-destructive");

    await user.click(within(menu).getByRole("menuitem", { name: "Complete" }));
    const question = await screen.findByRole("alertdialog", { name: "Complete this workout now?" });
    expect(onEnd).not.toHaveBeenCalled();
    await user.click(within(question).getByRole("button", { name: "Complete" }));
    expect(onEnd).toHaveBeenCalledOnce();

    await user.click(screen.getByRole("button", { name: "Workout options" }));
    await user.click(screen.getByRole("menuitem", { name: "Discard" }));
    await user.click(await screen.findByRole("button", { name: "Discard" }));
    expect(onDiscard).toHaveBeenCalledOnce();
  });

  it("keeps options disabled when actions are disabled", () => {
    render(
      <WorkoutActions
        disabled
        onEnd={vi.fn()}
        onDiscard={vi.fn()}
      />
    );

    expect(screen.getByRole("button", { name: "Workout options" })).toBeDisabled();
  });

  it("keeps non-terminal actions as direct buttons", () => {
    const onRestore = vi.fn();
    const onUndo = vi.fn();
    const onSkipRest = vi.fn();

    render(
      <WorkoutActions
        canRestore
        canUndo
        onRestore={onRestore}
        onUndo={onUndo}
        onSkipRest={onSkipRest}
      />
    );

    expect(screen.getByRole("button", { name: "Restore set" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Undo last completion" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Skip rest" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Workout options" })).not.toBeInTheDocument();
  });
});

it("has no text outside the messages, in the menu and its questions too", async () => {
  const user = userEvent.setup();
  const act = vi.fn();
  render(
    <>
      <WorkoutActions canUndo canRestore onUndo={act} onRestore={act} onSkipRest={act} onEnd={act} onDiscard={act} onDeviceControl={act} />
      <ConfirmHost />
    </>,
    { wrapper: Marked }
  );
  for (const [item, title] of [
    ["⟦Complete⟧", "⟦Complete this workout now?⟧"],
    ["⟦Discard⟧", "⟦Discard this workout?⟧"],
  ]) {
    await user.click(screen.getByRole("button", { name: "⟦Workout options⟧" }));
    expect(untranslatedText()).toEqual([]);
    await user.click(screen.getByRole("menuitem", { name: item }));
    await screen.findByRole("alertdialog", { name: title });
    expect(untranslatedText()).toEqual([]);
    await user.click(screen.getByRole("button", { name: "⟦Cancel⟧" }));
  }
});
