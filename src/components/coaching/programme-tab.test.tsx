import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { toast } from "@/components/ui/toast";
import type { RouterOutputs } from "@/lib/trpc";
import { refuse, renderWithApi, type Handlers } from "@/test/api";
import { Marked, Portuguese, untranslatedText } from "@/test/locale";
import { ProgrammeTab } from "./programme-tab";

type Template = RouterOutputs["coach"]["programme"]["list"][number];
const CLIENT = "c-ines";
const listed = { equipment: null, isCustom: false, own: false } as const;
const squat = { ...listed, id: "7a000000-0000-4000-8000-000000000001", name: "Squat", muscleGroup: "legs" as const };
const plank = { ...listed, id: "7a000000-0000-4000-8000-000000000002", name: "Plank", muscleGroup: "core" as const };
const row = (over: Partial<Template["template_exercises"][number]> = {}) => ({
  id: "r1",
  exerciseId: squat.id,
  orderIndex: 0,
  sets: 3,
  mode: "Reps" as const,
  repsMin: 8,
  repsMax: 12,
  targetSeconds: null,
  rpeTarget: 8,
  restTimeSeconds: 90,
  exercise: squat,
  ...over,
});
const coached: Template = {
  id: "t-coached",
  name: "Lower",
  dayNumber: 1,
  archivedAt: null,
  updatedAt: "2027-01-02T10:00:00.123Z",
  editable: true,
  template_exercises: [
    row(),
    row({ id: "r2", exerciseId: plank.id, exercise: plank, mode: "Duration", repsMin: null, repsMax: null, targetSeconds: 40, rpeTarget: null, sets: 2 }),
  ],
};
const own: Template = { ...coached, id: "t-own", name: "Beach day", dayNumber: 3, editable: false, template_exercises: [row()] };
const gone: Template = { ...coached, id: "t-gone", name: "Old lower", archivedAt: "2027-01-01T00:00:00.000Z", updatedAt: "2027-01-01T00:00:00.000Z" };

beforeEach(() => toast.dismiss());

const open = (over: Handlers = {}, options?: Parameters<typeof renderWithApi>[2]) => ({
  user: userEvent.setup(),
  ...renderWithApi(
    <ProgrammeTab clientId={CLIENT} />,
    {
      "coach.programme.list": () => [coached, gone, own],
      "coach.programme.get": () => coached,
      "coach.programme.exercises": () => [plank, squat],
      "coach.programme.create": () => ({ id: "t-new" }),
      "coach.programme.update": () => ({ id: coached.id }),
      "coach.programme.archive": () => ({ id: coached.id }),
      "coach.programme.restore": () => ({ id: gone.id }),
      ...over,
    },
    options
  ),
});
const card = async (name: string) =>
  within((await screen.findByRole("heading", { name })).closest<HTMLElement>('[data-slot="card"]')!);
const sent = (request: ReturnType<typeof vi.fn>, path: string) =>
  request.mock.calls.filter(([called]) => called === path).map(([, input]) => input);

describe("the programme of a client", () => {
  it("lists the templates by day, with what each exercise asks for", async () => {
    const { request } = open();
    const lower = await card("Lower");
    expect(screen.getAllByRole("heading").map((one) => one.textContent)).toEqual([
      "Day 1", "Lower", "Old lower", "Day 3", "Beach day",
    ]);
    expect(lower.getAllByRole("listitem").map((one) => one.textContent)).toEqual([
      "Squat3 × 8-1290 sec rest · RPE 8",
      "Plank2 × 40 sec90 sec rest",
    ]);
    expect(sent(request, "coach.programme.list")).toEqual([{ clientId: CLIENT }]);
  });

  it("lets the coach change only what they wrote", async () => {
    open();
    const names = async (name: string) =>
      (await card(name)).queryAllByRole("button").map((one) => one.getAttribute("aria-label"));
    expect(await names("Lower")).toEqual(["Edit Lower", "Archive Lower"]);
    expect(await names("Old lower")).toEqual(["Restore Old lower"]);
    expect(await names("Beach day")).toEqual([]);
    expect((await card("Beach day")).getByText("Client's own")).toBeVisible();
    expect((await card("Lower")).getByText("From you")).toBeVisible();
  });

  it("creates a template on the first free day, from the exercises of this client", async () => {
    const { user, request } = open();
    await card("Lower");
    await user.click(screen.getByRole("button", { name: "Create template" }));
    const form = within(await screen.findByRole("dialog"));
    expect(form.getByLabelText("Day")).toHaveTextContent("Day 2");
    await user.type(form.getByLabelText("Template name"), "Upper");
    await user.click(form.getByRole("button", { name: "Add exercise" }));
    await user.click(await screen.findByRole("heading", { name: "Plank", level: 4 }));
    await user.click(form.getByRole("button", { name: "Create template" }));
    expect(await screen.findByText("Template created")).toBeVisible();
    expect(sent(request, "coach.programme.create")).toEqual([
      {
        clientId: CLIENT,
        data: {
          name: "Upper",
          dayNumber: 2,
          exercises: [
            {
              exerciseId: plank.id,
              orderIndex: 0,
              sets: 3,
              mode: "Reps",
              repsMin: 8,
              repsMax: 12,
              targetSeconds: null,
              rpeTarget: null,
              restTimeSeconds: 120,
            },
          ],
        },
      },
    ]);
    expect(sent(request, "exercise.getAll")).toEqual([]);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sent(request, "coach.programme.list")).toHaveLength(2);
  });

  it.each([
    ["TEMPLATE_NOT_COACHED", 409, /^This template belongs to your client/],
    ["TEMPLATE_CHANGED", 409, /^This template has changed since you opened it/],
    ["EXERCISE_REPEATED", 409, /^This template has the same exercise twice/],
    ["EXERCISE_NOT_AVAILABLE", 404, /^This template has an exercise that is not available/],
    ["CLIENT_NOT_FOUND", 404, /^This person is not your client/],
  ])("keeps the typed values when a save is refused with %s", async (code, status, sentence) => {
    const { user, request } = open({
      "coach.programme.update": () => refuse(status, code, "secret"),
    });
    await user.click((await card("Lower")).getByRole("button", { name: "Edit Lower" }));
    const form = within(await screen.findByRole("dialog"));
    const sets = (await form.findAllByLabelText("Sets"))[0];
    await user.clear(sets);
    await user.type(sets, "5");
    await user.click(form.getByRole("button", { name: "Save changes" }));
    expect(await form.findByText(sentence)).toBeVisible();
    expect(sets).toHaveValue("5");
    expect(form.getByLabelText("Template name")).toHaveValue("Lower");
    expect(document.body).not.toHaveTextContent("secret");
    expect(sent(request, "coach.programme.update")[0]).toMatchObject({
      clientId: CLIENT,
      templateId: coached.id,
      updatedAt: coached.updatedAt,
      data: { name: "Lower", exercises: [{ sets: 5 }, { sets: 2 }] },
    });
  });

  it("saves over the version that the form shows, not one that was read later", async () => {
    let version = coached;
    const { user, request, queryClient } = open({ "coach.programme.get": () => version });
    await user.click((await card("Lower")).getByRole("button", { name: "Edit Lower" }));
    const form = within(await screen.findByRole("dialog"));
    const name = await form.findByLabelText("Template name");
    version = { ...coached, name: "Changed elsewhere", updatedAt: "2027-01-03T00:00:00.000Z" };
    await queryClient.refetchQueries();
    await waitFor(() => expect(sent(request, "coach.programme.get")).toHaveLength(2));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(name).toHaveValue("Lower");
    await user.click(form.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(sent(request, "coach.programme.update")).toMatchObject([
        { updatedAt: coached.updatedAt, data: { name: "Lower" } },
      ])
    );
  });

  it("archives and restores, and says why it could not", async () => {
    let refused = false;
    const { user, request } = open({
      "coach.programme.restore": () => (refused ? refuse(404, "TEMPLATE_NOT_FOUND") : { id: gone.id }),
    });
    await user.click((await card("Lower")).getByRole("button", { name: "Archive Lower" }));
    expect(await screen.findByText("Template archived")).toBeVisible();
    expect(sent(request, "coach.programme.archive")).toEqual([
      { clientId: CLIENT, templateId: coached.id, updatedAt: coached.updatedAt },
    ]);
    await user.click((await card("Old lower")).getByRole("button", { name: "Restore Old lower" }));
    expect(await screen.findByText("Template restored")).toBeVisible();
    expect(sent(request, "coach.programme.restore")).toEqual([
      { clientId: CLIENT, templateId: gone.id, updatedAt: gone.updatedAt },
    ]);
    refused = true;
    await user.click((await card("Old lower")).getByRole("button", { name: "Restore Old lower" }));
    expect(await screen.findByText("This template is not available.")).toBeVisible();
  });

  it("shows nothing of a client who has ended the coaching", async () => {
    let ended = false;
    const { queryClient } = open({
      "coach.programme.list": () => (ended ? refuse(404, "CLIENT_NOT_FOUND") : [coached]),
    });
    await card("Lower");
    ended = true;
    await queryClient.refetchQueries();
    expect(await screen.findByText(/^This person is not your client/)).toBeVisible();
    expect(screen.queryByText("Lower")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("its text", () => {
  const data = ["Lower", "Old lower", "Beach day", "Squat", "Plank"];

  it("comes from the messages", async () => {
    const { user } = open({}, { wrapper: Marked });
    await screen.findByRole("heading", { name: "Lower" });
    expect(untranslatedText(data)).toEqual([]);
    await user.click(screen.getByRole("button", { name: "⟦Edit Lower⟧" }));
    await screen.findByRole("dialog", { name: "⟦Edit template⟧" });
    await screen.findAllByLabelText("⟦Sets⟧");
    expect(untranslatedText(data)).toEqual([]);
  });

  it("invites to write the first template", async () => {
    open({ "coach.programme.list": () => [] }, { wrapper: Marked });
    expect(await screen.findByText(/^⟦This client has no templates yet/)).toBeVisible();
    expect(untranslatedText()).toEqual([]);
  });

  it("is Portuguese for a Portuguese coach", async () => {
    open({}, { wrapper: Portuguese });
    const lower = await card("Lower");
    expect(lower.getByText("Criado por ti")).toBeVisible();
    expect(lower.getAllByRole("listitem")[0]).toHaveTextContent("Squat3 × 8-1290 s de descanso · RPE 8");
    expect((await card("Beach day")).getByText("Do cliente")).toBeVisible();
  });
});
