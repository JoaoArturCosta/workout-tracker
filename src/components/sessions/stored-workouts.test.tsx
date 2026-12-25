import { screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { deleteOfflineDb, getDeviceId } from "@/lib/offline-workouts/db";
import { serverWorkout, USER_A } from "@/lib/offline-workouts/fixtures";
import { adoptServer, findStoredActiveWorkout } from "@/lib/offline-workouts/store";
import { Marked, Portuguese, untranslatedText } from "@/test/locale";
import { renderWithRouter } from "@/test/router";
import { StoredWorkouts } from "./stored-workouts";

const mocks = vi.hoisted(() => ({
  status: "unauthenticated",
  current: {} as object,
}));
vi.mock("@/components/sessions/unsynced-workouts", () => ({
  UnsyncedWorkouts: () => null,
}));
vi.mock("@/hooks/use-account", () => ({
  useAccount: () => ({ userId: "user-a", known: true }),
}));
vi.mock("@/lib/session-client", () => ({
  useSession: () => ({ status: mocks.status, data: null }),
}));
vi.mock("@/lib/trpc", () => ({
  api: { session: { getCurrent: { useQuery: () => mocks.current } } },
}));

describe("StoredWorkouts", () => {
  let deviceId: string;
  beforeEach(async () => {
    await deleteOfflineDb();
    deviceId = await getDeviceId();
    await adoptServer(serverWorkout({ controllerDeviceId: deviceId }));
    mocks.status = "unauthenticated";
    mocks.current = {};
  });

  it("links to the Active workout when nobody can say who is signed in", async () => {
    await renderWithRouter(<StoredWorkouts />);
    expect(await screen.findByText("Push. Saved on this device.")).toBeVisible();
    expect(screen.getByRole("link", { name: "Resume" })).toHaveAttribute(
      "href",
      `/sessions/${serverWorkout().id}`
    );
  });

  it("has no text outside the messages", async () => {
    await renderWithRouter(<StoredWorkouts />, { wrapper: Marked });
    expect(await screen.findByText("⟦Push. Saved on this device.⟧")).toBeVisible();
    expect(untranslatedText()).toEqual([]);
  });

  it("names a workout that has no name", async () => {
    const nameless = { templateName: null } as unknown as { templateName: string };
    await adoptServer(serverWorkout({ revision: 9, controllerDeviceId: deviceId, ...nameless }));
    await renderWithRouter(<StoredWorkouts />, { wrapper: Portuguese });
    expect(await screen.findByText("Treino. Guardado neste dispositivo.")).toBeVisible();
  });

  it("forgets it when the server says there is none", async () => {
    mocks.status = "authenticated";
    mocks.current = { data: null, dataUpdatedAt: Date.now() + 1_000 };
    await renderWithRouter(<StoredWorkouts />);
    await waitFor(async () =>
      expect(await findStoredActiveWorkout(USER_A, deviceId)).toBeNull()
    );
    expect(screen.queryByText("Active workout")).toBeNull();
  });
});
