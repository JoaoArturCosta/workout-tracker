import { screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { Marked, Portuguese, render, untranslatedText } from "@/test/locale";
import { RestTimer } from "./rest-timer";

const startedAt = new Date(2026, 11, 1, 17, 5, 9);
const dueAt = new Date(startedAt.getTime() + 90_000);
const timer = <RestTimer startedAt={startedAt} dueAt={dueAt} onSkip={vi.fn()} />;

beforeEach(() => void vi.useFakeTimers({ now: startedAt }));
afterEach(() => void vi.useRealTimers());

it("has no text outside the messages, resting or finished", () => {
  const view = render(timer, { wrapper: Marked });
  expect(untranslatedText()).toEqual([]);
  vi.setSystemTime(dueAt);
  view.unmount();
  render(timer, { wrapper: Marked });
  expect(screen.getByText("⟦Rest finished⟧")).toBeVisible();
  expect(untranslatedText()).toEqual([]);
});

it("counts down in English", () => {
  render(timer);
  expect(screen.getByText("1:30 remaining")).toBeVisible();
});

it("says when it started in the language of the app", () => {
  render(timer, { wrapper: Portuguese });
  expect(screen.getByText("Tempo restante: 1:30")).toBeVisible();
  expect(screen.getByText("Começou às 17:05:09")).toBeInTheDocument();
});
