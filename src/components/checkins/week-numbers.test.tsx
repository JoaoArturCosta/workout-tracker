import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { checkinServer, NO_DAY, NO_TARGETS } from "@/test/checkins";
import { Marked, Portuguese, render, untranslatedText } from "@/test/locale";
import { WeekNumbers } from "./week-numbers";

const targets = {
  ...NO_TARGETS,
  caloriesKcal: 2150,
  sleepHours: 7.5,
  steps: 9000,
  cardioMinutesWeek: 150,
  workoutsWeek: 3,
  waterL: 2.5,
};
/** The week from 1 February, after one with a weight of 81. It has ended. */
function week(options: Parameters<typeof checkinServer>[0] = {}) {
  const server = checkinServer({ targets, workouts: 3, today: "2027-02-08", ...options });
  server.days.set("2027-01-27", { ...NO_DAY, weightKg: 81 });
  server.days.set("2027-02-01", { ...NO_DAY, weightKg: 80.5, caloriesKcal: 2100, sleepHours: 8, steps: 8000, cardioMinutes: 40 });
  server.days.set("2027-02-02", { ...NO_DAY, weightKg: 80, caloriesKcal: 2141, sleepHours: 7.5, steps: 9000 });
  server.days.set("2027-02-04", { ...NO_DAY, caloriesKcal: 2000 });
  return server.clientWeek("2027-02-01");
}
/** What stands beside a name, without the line break between its parts. */
const row = (name: string) => {
  const term = screen.getAllByRole("term").find(({ textContent }) => textContent === name);
  if (!term) throw new Error(`No row ${name}`);
  return within(term.parentElement!).getAllByRole("definition").map(({ textContent }) => textContent);
};

describe("the numbers of a week", () => {
  it("are averages with their day counts, and the difference from each target", () => {
    render(<WeekNumbers week={week()} />);
    expect(row("Weight")).toEqual(["80.25 kg", "2 days"]);
    expect(row("Weight change")).toEqual(["-0.75 kg", "From the average of the week before"]);
    expect(row("Calories")).toEqual(["2080 kcal", "3 days. Target: 2150 kcal (-70)"]);
    expect(row("Protein")).toEqual(["—", "No days"]);
    expect(row("Sleep")).toEqual(["7.8 h", "2 days. Target: 7.5 h (+0.3)"]);
  });

  it("give the average weight both decimals, as the coach reads it", () => {
    const { summary, ...rest } = week();
    const averages = { ...summary.averages, weightKg: { average: 80.4, days: 2 } };
    render(<WeekNumbers week={{ ...rest, summary: { ...summary, averages } }} />);
    expect(row("Weight")).toEqual(["80.40 kg", "2 days"]);
  });

  it("have a verdict on steps, cardio and workouts only", () => {
    render(<WeekNumbers week={week()} />);
    expect(row("Steps per day")).toEqual(["8500", "2 days. Target: 9000", "Not met"]);
    expect(row("Cardio per week")).toEqual(["40 min", "1 day. Target: 150 min", "Not met"]);
    expect(row("Workouts per week")).toEqual(["3", "Target: 3", "Met"]);
    // It has a target and no field to log it.
    expect(row("Water")).toEqual(["—", "Target: 2.5 L. Not logged here"]);
    expect(screen.getAllByText(/^(Met|Not met)$/)).toHaveLength(3);
  });

  it("do not say that a target was missed before the week ends", () => {
    render(<WeekNumbers week={week({ today: "2027-02-07" })} />);
    expect(row("Steps per day")).toEqual(["8500", "2 days. Target: 9000"]);
    expect(row("Cardio per week")).toEqual(["40 min", "1 day. Target: 150 min"]);
    expect(row("Workouts per week")).toEqual(["3", "Target: 3", "Met"]);
  });

  it("have no verdict on steps before the week ends, because the average can still fall", () => {
    const targets = { ...NO_TARGETS, steps: 8000 };
    const { rerender } = render(<WeekNumbers week={week({ targets, today: "2027-02-07" })} />);
    expect(row("Steps per day")).toEqual(["8500", "2 days. Target: 8000"]);
    rerender(<WeekNumbers week={week({ targets, today: "2027-02-08" })} />);
    expect(row("Steps per day")).toEqual(["8500", "2 days. Target: 8000", "Met"]);
  });

  it("show no targets and no change when there are none", () => {
    render(<WeekNumbers week={week({ targets: null, sharedFrom: "2027-02-01" })} />);
    expect(row("Weight change")).toEqual(["—", "Needs a weight in this week and the one before"]);
    expect(row("Calories")).toEqual(["2080 kcal", "3 days"]);
    expect(row("Workouts per week")).toEqual(["3"]);
    expect(screen.queryByText("Water")).toBeNull();
    expect(screen.queryByText(/Target|et$/)).toBeNull();
  });

  it("say from which day they count when the coaching started in the week", () => {
    const { rerender } = render(<WeekNumbers week={week()} sharedFrom="2027-02-01" />);
    expect(screen.queryByText(/count only/)).toBeNull();
    rerender(<WeekNumbers week={week()} sharedFrom="2027-02-03" />);
    expect(screen.getByText("These numbers count only the days from Feb 3, 2027, which your coach sees.")).toBeVisible();
  });

  it("are in Portuguese, with a comma", () => {
    render(<WeekNumbers week={week()} />, { wrapper: Portuguese });
    expect(row("Peso")).toEqual(["80,25 kg", "2 dias"]);
    expect(row("Sono")).toEqual(["7,8 h", "2 dias. Meta: 7,5 h (+0,3)"]);
    expect(row("Cardio por semana")).toEqual(["40 min", "1 dia. Meta: 150 min", "Não atingida"]);
  });

  it("take every word from the messages", () => {
    render(<WeekNumbers week={week()} sharedFrom="2027-02-03" />, { wrapper: Marked });
    expect(untranslatedText()).toEqual([]);
  });
});
