import { screen } from "@testing-library/react";
import { expect, it } from "vitest";

import type { PriorSetValues } from "@/lib/types";
import { renderWithApi } from "@/test/api";
import { English, Marked, Portuguese, untranslatedText } from "@/test/locale";
import { PreviousSessionValues } from "./previous-session-values";

const prior = {
  externalLoadKg: 62.5,
  actualReps: 8,
  actualSeconds: null,
  rpe: 8,
} as PriorSetValues;

const show = (values: PriorSetValues | null, wrapper: typeof Marked, mode = "Reps") =>
  renderWithApi(
    <PreviousSessionValues templateId="t" exerciseId="e" mode={mode} setNumber={2} prior={values} />,
    {},
    { wrapper }
  );

it.each([
  ["values", prior, "Reps"],
  ["a time", { ...prior, actualReps: null, actualSeconds: 45, rpe: null }, "Duration"],
  ["nothing", null, "Reps"],
] as const)("has no text outside the messages with %s", (_name, values, mode) => {
  show(values, Marked, mode);
  expect(untranslatedText()).toEqual([]);
});

it("writes the load with the comma of the language", () => {
  show(prior, Portuguese);
  expect(screen.getByText("62,5 kg · 8 reps · RPE 8")).toBeVisible();
  expect(screen.getByText("Série 2")).toBeVisible();
});

it("keeps the English values", () => {
  show(prior, English);
  expect(screen.getByText("62.5 kg · 8 reps · RPE 8")).toBeVisible();
});
