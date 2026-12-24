import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ActiveWorkout } from "@/hooks/use-active-workout";
import { DEVICE_A, DEVICE_B, serverWorkout, SESSION_ID, setId } from "@/lib/offline-workouts/fixtures";
import type { LocalWorkout } from "@/lib/offline-workouts/models";
import { toSnapshot } from "@/lib/offline-workouts/store";
import type { SessionWithExercises } from "@/lib/types";
import { refuse, renderWithApi, type Handlers } from "@/test/api";
import { breakStorage } from "@/test/storage";
import { English, Marked, Portuguese, speak, Switching, untranslatedText } from "@/test/locale";
import SessionPage from "./session";

const mocks = vi.hoisted(() => ({
  auth: "authenticated",
  online: true,
  active: {} as object,
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a href="#">{children}</a>,
}));
vi.mock("@/lib/session-client", () => ({
  signIn: vi.fn(),
  useSession: () => ({ status: mocks.auth, data: null }),
}));
vi.mock("@/hooks/use-device-id", () => ({ useDeviceId: () => DEVICE_A }));
vi.mock("@/hooks/use-online", () => ({ useOnline: () => mocks.online }));
vi.mock("@/hooks/use-active-workout", () => ({ useActiveWorkout: () => mocks.active }));

/** The page with what the hook found. */
function open(
  { workout = {}, local, ...found }: Partial<Omit<ActiveWorkout, "local">> & {
    workout?: Partial<SessionWithExercises> | null;
    local?: Partial<LocalWorkout>;
  } = {},
  { wrapper = Marked, ...handlers }: Handlers & { wrapper?: typeof Marked } = {}
) {
  const server = workout ? serverWorkout(workout) : undefined;
  mocks.active = {
    server,
    serverError: null,
    local: {
      snapshot: server ? toSnapshot(server) : null,
      queue: [],
      block: null,
      archived: false,
      ...local,
    },
    sync: { type: "idle" },
    change: vi.fn(async () => true),
    refresh: vi.fn(async () => {}),
    takeServerVersion: vi.fn(async () => true),
    ...found,
  } satisfies ActiveWorkout;
  return renderWithApi(
    <SessionPage sessionId={SESSION_ID} />,
    {
      "session.getPriorSetValues": () => null,
      "device.register": () => ({}),
      "device.list": () => [
        { deviceId: DEVICE_A, label: "Mac", lastSeenAt: new Date() },
        { deviceId: DEVICE_B, label: null, lastSeenAt: "2026-12-01T12:00:00.000Z" },
      ],
      ...handlers,
    },
    { wrapper }
  );
}

const DATA = ["Push", "bench", "row", "Mac"];
const queued = (count: number, reason: string) =>
  ({ sync: { type: "queued", count, reason } }) as Pick<ActiveWorkout, "sync">;
const block = { kind: "stale", code: "STALE_REVISION", message: "Server English" } as const;
const openControl = async (name = "⟦Workout options⟧", item = "⟦Device control⟧") => {
  await userEvent.click(screen.getByRole("button", { name }));
  await userEvent.click(screen.getByRole("menuitem", { name: item }));
  return screen.findByRole("dialog");
};

beforeEach(() => {
  Object.assign(mocks, { auth: "authenticated", online: true });
});

describe("the workout page has no text outside the messages", () => {
  it.each([
    ["loading", { workout: null }],
    ["unavailable", { workout: null, serverError: "noWorkoutHere", local: { archived: true } }],
    ["active", {}],
    ["resting", { workout: { rest: { startedAt: new Date(), dueAt: new Date(Date.now() + 60_000) } as never } }],
    ["offline", queued(1, "offline")],
    ["on a bad connection", queued(2, "retrying")],
    ["waiting for its account", queued(2, "signed-out")],
    ["failing on the server", queued(1, "failing")],
    ["blocked", { sync: { type: "blocked", count: 1, block } }],
    ["without storage", { sync: { type: "storage-error", message: "storage" } }],
    ["controlled elsewhere", { workout: { controllerDeviceId: DEVICE_B } }],
    ["ended", { workout: { status: "Partial" }, local: { archived: true } }],
  ] as [string, Parameters<typeof open>[0]][])("when %s", async (_name, found) => {
    open(found);
    await screen.findAllByText(/⟦/);
    expect(untranslatedText(DATA)).toEqual([]);
  });

  it("when signed out", () => {
    mocks.auth = "unauthenticated";
    open({ workout: null });
    expect(screen.getByText("⟦Sign in to view this workout.⟧")).toBeVisible();
    expect(untranslatedText()).toEqual([]);
  });

  it("in the questions it asks", async () => {
    const last = serverWorkout();
    for (const { sets } of last.occurrences) {
      for (const set of sets) if (set.id !== setId(1)) set.status = "Skipped";
    }
    last.occurrences[0].sets[0].actualReps = 8;
    open({ workout: { occurrences: last.occurrences } });
    await userEvent.click(screen.getByRole("checkbox", { name: "⟦Complete bench set 1⟧" }));
    const question = await screen.findByRole("alertdialog", { name: "⟦Complete this workout?⟧" });
    expect(within(question).getByRole("button", { name: "⟦Complete⟧" })).toBeVisible();
    expect(untranslatedText(DATA)).toEqual([]);
  });

  it.each([
    ["the devices", {}, true, "⟦Unnamed device⟧"],
    ["a lost session", { "device.list": () => refuse(401, "UNAUTHORIZED") }, true, "⟦Sign in to hand off.⟧"],
    ["a failed read", { "device.list": () => refuse(500, "INTERNAL_SERVER_ERROR") }, true, "⟦Your devices can't be loaded. Trying again…⟧"],
    ["no connection", {}, false, "⟦You are offline. Connect to hand off.⟧"],
  ])("in device control, with %s", async (_name, handlers, online, text) => {
    mocks.online = online;
    open({}, handlers);
    const dialog = await openControl();
    expect(await within(dialog).findByText(text)).toBeVisible();
    expect(untranslatedText([...DATA, "Dec 1, 2026"])).toEqual([]);
  });

  it("when it takes over control", async () => {
    open(
      { workout: { controllerDeviceId: DEVICE_B } },
      {
        "session.getById": () => serverWorkout(),
        "device.replaceLostDevice": () => ({}),
      }
    );
    const dialog = await openControl();
    await userEvent.click(within(dialog).getByRole("button", { name: "⟦Replace lost device⟧" }));
    const question = await screen.findByRole("alertdialog", { name: "⟦Replace the lost controller?⟧" });
    expect(untranslatedText(DATA)).toEqual([]);
    await userEvent.click(within(question).getByRole("button", { name: "⟦Replace⟧" }));
    expect(await screen.findByText("⟦This device now controls the workout⟧")).toBeVisible();
  });
});

describe("the workout page in Portuguese", () => {
  it("counts the changes that wait", () => {
    const { show } = open(queued(1, "offline"), { wrapper: Portuguese });
    expect(screen.getByText("Estás offline. 1 alteração vai sincronizar mais tarde.")).toBeVisible();
    mocks.active = { ...mocks.active, ...queued(2, "offline") };
    show(<SessionPage sessionId={SESSION_ID} />);
    expect(screen.getByText("Estás offline. 2 alterações vão sincronizar mais tarde.")).toBeVisible();
  });

  it("gives the reason why a workout cannot be loaded or stored", () => {
    const { show } = open({ workout: null, serverError: "noWorkoutHere" }, { wrapper: Portuguese });
    expect(
      screen.getByText("Não foi possível carregar este treino. A tua conta não tem nenhum treino neste endereço.")
    ).toBeVisible();
    mocks.active = {
      ...mocks.active,
      server: serverWorkout(),
      serverError: null,
      sync: { type: "storage-error", message: "storage" },
    };
    show(<SessionPage sessionId={SESSION_ID} />);
    expect(
      screen.getByText("Não é possível guardar alterações neste dispositivo. Não foi possível usar o armazenamento deste dispositivo.")
    ).toBeVisible();
  });

  it("names a workout that has no name", () => {
    open({ workout: { templateName: null } }, { wrapper: Portuguese });
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(/^Treino$/);
  });

  it("says who controls the workout and when a device was last seen", async () => {
    open({}, { wrapper: Portuguese });
    const dialog = await openControl("Opções do treino", "Controlo do dispositivo");
    expect(within(dialog).getByText("A controlar")).toBeVisible();
    expect(await within(dialog).findByText("Aberto em 01/12/2026")).toBeVisible();
    expect(
      within(dialog).getByRole("button", { name: "Passar o controlo para Dispositivo sem nome" })
    ).toBeEnabled();
  });

  it("says that it is read-only", async () => {
    open({ workout: { controllerDeviceId: DEVICE_B } }, { wrapper: Portuguese });
    const dialog = await openControl("Opções do treino", "Controlo do dispositivo");
    expect(within(dialog).getByText("Só de leitura")).toBeVisible();
  });
});

it("says that storage failed when the recovery copy cannot be read", async () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  const storage = breakStorage();
  open({ local: { archived: true } }, { wrapper: English });
  await userEvent.click(screen.getByRole("button", { name: "Export recovery copy" }));
  expect(await screen.findByText("Unable to use offline storage.")).toBeVisible();
  storage.mockRestore();
  logged.mockRestore();
});

it("says in the language of that moment that the server lost the workout", async () => {
  let answer: (value: boolean) => void = () => {};
  open(
    {
      sync: { type: "blocked", count: 1, block },
      takeServerVersion: () => new Promise((resolve) => { answer = resolve; }),
    },
    { wrapper: Switching }
  );
  await userEvent.click(screen.getByRole("button", { name: "Use server version" }));
  const question = await screen.findByRole("alertdialog");
  await userEvent.click(within(question).getByRole("button", { name: "Use server version" }));
  act(() => speak("pt-PT"));
  answer(false);
  expect(await screen.findByText(/^O servidor já não tem este treino/)).toBeVisible();
});

it("keeps the English of the workout page", async () => {
  const { show } = open(queued(1, "offline"), { wrapper: English });
  expect(screen.getByText("You are offline. 1 change will sync later.")).toBeVisible();
  mocks.active = { ...mocks.active, ...queued(2, "retrying") };
  show(<SessionPage sessionId={SESSION_ID} />);
  expect(screen.getByText("The connection is unstable. 2 changes will sync later.")).toBeVisible();
  mocks.active = { ...mocks.active, ...queued(1, "signed-out") };
  show(<SessionPage sessionId={SESSION_ID} />);
  expect(
    screen.getByText("Sign in with the account that started this workout to sync 1 change.")
  ).toBeVisible();
  const dialog = await openControl("Workout options", "Device control");
  expect(
    within(dialog).getByText("Controller epoch 1 · revision 3 · 0 pending changes")
  ).toBeVisible();
  expect(await within(dialog).findByText("Opened Dec 1, 2026")).toBeVisible();
});
