import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithApi } from "@/test/api";
import { English, Marked, Portuguese, speak, Switching, untranslatedText } from "@/test/locale";
import TemplatesPage from "./templates";

const mocks = vi.hoisted(() => ({ auth: "authenticated" }));
vi.mock("@/lib/session-client", () => ({
  signIn: vi.fn(),
  useSession: () => ({ status: mocks.auth, data: { user: { id: "me" } } }),
}));
// The editor waits for a later phase.
vi.mock("@/components/templates/create-template-form", () => ({ CreateTemplateForm: () => null }));
vi.mock("@/components/templates/edit-template-form", () => ({ EditTemplateForm: () => null }));

const bench = { id: "1", sets: 3, restTimeSeconds: 60, mode: "Reps", repsMin: 8, repsMax: 12, exercise: { name: "Bench" } };
const plank = { id: "2", sets: 1, restTimeSeconds: 30, mode: "Duration", targetSeconds: 45, exercise: null };
const push = { id: "p", name: "Push", dayNumber: 1, archivedAt: null, template_exercises: [bench, plank] };
const old = { ...push, id: "o", name: "Old", archivedAt: "2026-12-01T00:00:00.000Z", template_exercises: [plank] };

const open = (wrapper: typeof Marked, templates: object[] = [push, old]) =>
  renderWithApi(
    <TemplatesPage />,
    {
      "template.getAll": () => templates,
      "template.duplicate": () => push,
      "template.archive": () => push,
      "template.restore": () => push,
    },
    { wrapper }
  );
const card = async (name: string) =>
  (await screen.findByText(name)).closest('[data-slot="card"]')?.textContent;

beforeEach(() => {
  mocks.auth = "authenticated";
});

describe("the template list", () => {
  it.each(["loading", "unauthenticated"])("has no text outside the messages when %s", (auth) => {
    mocks.auth = auth;
    open(Marked);
    expect(untranslatedText()).toEqual([]);
  });

  it("has no text outside the messages, in its dialogs and toasts too", async () => {
    const user = userEvent.setup();
    open(Marked);
    await screen.findByText("Push");
    const none = () => expect(untranslatedText(["Push", "Old", "Bench"])).toEqual([]);
    none();
    for (const [action, toast] of [
      ["Duplicate", "Template duplicated"],
      ["Archive", "Template archived"],
      ["Restore", "Template restored"],
    ]) {
      await user.click(screen.getByRole("button", { name: `⟦${action}⟧` }));
      expect(await screen.findByText(`⟦${toast}⟧`)).toBeVisible();
      none();
    }
    for (const [action, title] of [["Create template", "Create template"], ["Edit", "Edit template"]]) {
      await user.click(screen.getByRole("button", { name: `⟦${action}⟧` }));
      await screen.findByRole("dialog", { name: `⟦${title}⟧` });
      none();
      await user.keyboard("{Escape}");
    }
  });

  it("has no text outside the messages when a day has none", async () => {
    open(Marked, []);
    expect(await screen.findByText("⟦No templates for Day 1.⟧")).toBeVisible();
    expect(untranslatedText()).toEqual([]);
  });

  it("counts in Portuguese", async () => {
    open(Portuguese);
    expect(await card("Push")).toBe("PushDia 12 exercícios4 séries210 s de descansoBench8-12 repsExercício45 s");
    expect(await card("Old")).toBe("OldDia 11 exercícioArquivado1 série30 s de descansoExercício45 s");
  });

  it("keeps its English", async () => {
    open(English);
    expect(await card("Push")).toBe("PushDay 12 exercises4 sets210 sec restBench8-12 repsExercise45 sec");
    expect(await card("Old")).toBe("OldDay 11 exercisesArchived1 sets30 sec restExercise45 sec");
  });

  it("confirms in the language of that moment", async () => {
    let answer: (value: object) => void = () => {};
    const { request } = renderWithApi(<TemplatesPage />, {
      "template.getAll": () => [push],
      "template.archive": () => new Promise<object>((resolve) => { answer = resolve; }),
    }, { wrapper: Switching });
    await userEvent.click(await screen.findByRole("button", { name: "Archive" }));
    await waitFor(() => expect(request).toHaveBeenCalledWith("template.archive", { id: "p" }));
    act(() => speak("pt-PT"));
    answer(push);
    expect(await screen.findByText("Plano arquivado")).toBeVisible();
  });
});
