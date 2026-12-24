import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { deleteOfflineDb } from "@/lib/offline-workouts/db";
import { DEVICE_A, DEVICE_B, serverWorkout, SESSION_ID } from "@/lib/offline-workouts/fixtures";
import { adoptServer } from "@/lib/offline-workouts/store";
import { refuse, renderWithApi, type Handlers } from "@/test/api";
import { English, speak, Switching } from "@/test/locale";
import { useDeviceControl } from "./use-device-control";

function Control({ register = false }: { register?: boolean }) {
  const { handOff, takeOver } = useDeviceControl({
    sessionId: SESSION_ID,
    deviceId: DEVICE_A,
    register,
    refresh: async () => {},
  });
  return (
    <>
      <button onClick={() => void handOff(DEVICE_B)}>Hand off</button>
      <button onClick={() => void takeOver()}>Take over</button>
    </>
  );
}

const open = (handlers: Handlers, wrapper = English) =>
  renderWithApi(
    <Control />,
    {
      "device.register": () => ({}),
      "session.getById": () => serverWorkout(),
      ...handlers,
    },
    { wrapper }
  );
const press = (name: string) => userEvent.click(screen.getByRole("button", { name }));

beforeEach(async () => {
  await deleteOfflineDb();
  await adoptServer(serverWorkout());
});

describe("useDeviceControl", () => {
  it.each([
    ["Hand off", "device.handoff", "O controlo passou para o outro dispositivo"],
    ["Take over", "device.replaceLostDevice", "Este dispositivo controla agora o treino"],
  ])("%s: confirms in the language of that moment", async (name, path, sentence) => {
    let answer: (value: object) => void = () => {};
    const { request } = open(
      { [path]: () => new Promise<object>((resolve) => { answer = resolve; }) },
      Switching
    );
    await press(name);
    await vi.waitFor(() => expect(request).toHaveBeenCalledWith(path, expect.anything()));
    act(() => speak("pt-PT"));
    answer({});
    expect(await screen.findByText(sentence)).toBeVisible();
  });

  it("says that this device could not be registered", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    renderWithApi(<Control register />, {
      "device.register": () => refuse(500, "INTERNAL_SERVER_ERROR"),
    });
    expect(await screen.findByText("Something went wrong. Please try again.")).toBeVisible();
    logged.mockRestore();
  });

  it("says that another device took control meanwhile", async () => {
    open({ "device.handoff": () => refuse(409, "STALE_CONTROLLER") });
    await press("Hand off");
    expect(await screen.findByText("Another device took control of this workout.")).toBeVisible();
  });

  it("says that control did not move, when nothing better is known", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    open({ "device.handoff": () => refuse(500, "INTERNAL_SERVER_ERROR") });
    await press("Hand off");
    expect(await screen.findByText("Unable to change control.")).toBeVisible();
    logged.mockRestore();
  });
});
