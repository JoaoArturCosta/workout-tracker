import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { LocaleScope } from "@/components/locale-provider";
import { deleteOfflineDb } from "@/lib/offline-workouts/db";
import {
  complete,
  DEVICE_A,
  DEVICE_B,
  serverWorkout,
  SESSION_ID,
  USER_A,
} from "@/lib/offline-workouts/fixtures";
import type { Locale } from "@/lib/i18n/locale";
import { refuse, renderWithApi } from "@/test/api";
import { useActiveWorkout } from "./use-active-workout";
import { useDeviceControl } from "./use-device-control";

vi.mock("@/hooks/use-account", () => ({ useAccount: () => ({ userId: USER_A, known: true }) }));

let speak: (locale: Locale) => void;
function Languages({ children }: { children: ReactNode }) {
  const [locale, setLocale] = useState<Locale>("en");
  speak = setLocale;
  return <LocaleScope locale={locale} adopt={() => {}}>{children}</LocaleScope>;
}

function Workout({ deviceId = DEVICE_A }: { deviceId?: string }) {
  const { local, serverError, sync, change, refresh } = useActiveWorkout({
    sessionId: SESSION_ID,
    deviceId,
    authenticated: true,
  });
  useDeviceControl({ sessionId: SESSION_ID, deviceId, register: true, refresh });
  return (
    <>
      <output>{local?.snapshot ? "loaded" : serverError ?? "nothing"}</output>
      <output data-testid="sync">{sync.type}</output>
      <button onClick={() => void change(complete(1))}>Complete</button>
    </>
  );
}

beforeEach(async () => {
  await deleteOfflineDb();
});

const answers = {
  "session.getById": () => serverWorkout(),
  "device.register": () => ({}),
  "session.command": () => refuse(409, "STALE_REVISION"),
};

describe("useActiveWorkout", () => {
  it("sends and registers nothing when the language changes", async () => {
    const { request } = renderWithApi(<Workout />, {
      ...answers,
      // No answer, so the command stays queued.
      "session.command": () => {
        throw new TypeError("Failed to fetch");
      },
    }, { wrapper: Languages });
    await screen.findByText("loaded");
    await userEvent.click(screen.getByText("Complete"));
    await waitFor(() =>
      expect(request).toHaveBeenCalledWith("session.command", expect.anything())
    );
    await waitFor(() => expect(screen.getByTestId("sync")).toHaveTextContent("queued"));
    const before = request.mock.calls.length;
    act(() => speak("pt-PT"));
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(request.mock.calls.slice(before)).toEqual([]);
  });

  it("explains in the current language why a change was not saved", async () => {
    renderWithApi(<Workout deviceId={DEVICE_B} />, answers, { wrapper: Languages });
    await screen.findByText("loaded");
    act(() => speak("pt-PT"));
    await userEvent.click(screen.getByText("Complete"));
    expect(await screen.findByText("Outro dispositivo controla este treino")).toBeVisible();
  });

  it("says once that the server refused a change", async () => {
    renderWithApi(<Workout />, answers, { wrapper: Languages });
    await screen.findByText("loaded");
    await userEvent.click(screen.getByText("Complete"));
    const sentence = /^The server rejected an offline change, because this workout was changed/;
    expect(await screen.findByText(sentence)).toBeVisible();
    act(() => speak("pt-PT"));
    expect(await screen.findAllByText(sentence)).toHaveLength(1);
  });

  it.each([
    [400, "BAD_REQUEST", "notAWorkout"],
    [404, "NOT_FOUND", "noWorkoutHere"],
    [500, "INTERNAL_SERVER_ERROR", "unexpected"],
  ])("explains a read that fails with %i", async (status, code, key) => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    renderWithApi(<Workout />, {
      ...answers,
      "session.getById": () => refuse(status, code, "select secret"),
    });
    expect(await screen.findByText(key)).toBeVisible();
    logged.mockRestore();
  });
});
