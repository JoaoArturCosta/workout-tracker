import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Portuguese, render } from "@/test/locale";
import { WorkoutHeader, type WorkoutHeaderProps } from "./workout-header";

describe("WorkoutHeader", () => {
  it("hides the end workout button when no header action is supplied", () => {
    render(
      <WorkoutHeader
        name="Leg day"
        status="Active"
        completedSets={1}
        totalSets={3}
      />
    );

    expect(screen.queryByRole("button", { name: "End workout" })).not.toBeInTheDocument();
  });

  it("does not show the end workout button after the workout ends", () => {
    render(
      <WorkoutHeader
        name="Leg day"
        status="Partial"
        completedSets={1}
        totalSets={3}
      />
    );

    expect(
      screen.queryByRole("button", { name: "End workout" })
    ).not.toBeInTheDocument();
  });
});

it("translates the status and counts the sets", () => {
  const header = (status: WorkoutHeaderProps["status"], totalSets = 3) => (
    <WorkoutHeader name="Leg day" status={status} completedSets={1} totalSets={totalSets} />
  );
  const view = render(header("Partial"), { wrapper: Portuguese });
  const text = () => screen.getByTestId("workout-header").textContent;
  expect(text()).toBe("Leg day1/3 sériesParcial");
  view.rerender(header("Active", 1));
  expect(text()).toBe("Leg day1/1 sérieAtivo");
  view.rerender(header("Sync-conflicted"));
  expect(text()).toBe("Leg day1/3 sériesConflito de sincronização");
  view.rerender(header("Sync-pending"));
  expect(text()).toBe("Leg day1/3 sériesPor sincronizar");
});

it("names a workout that has no name", () => {
  render(<WorkoutHeader name={null} status="Active" completedSets={1} totalSets={1} />);
  expect(screen.getByRole("heading")).toHaveTextContent("Workout");
  expect(screen.getByText("1/1 sets")).toBeVisible();
});
