import { screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { renderWithApi } from "@/test/api";
import { breakStorage } from "@/test/storage";
import { useDeviceId } from "./use-device-id";

function Device() {
  return <output>{useDeviceId() ?? "none"}</output>;
}

it("says that this device's storage does not work", async () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  const storage = breakStorage();
  renderWithApi(<Device />, {});
  expect(await screen.findByText("Unable to use offline storage.")).toBeVisible();
  expect(screen.getByText("none")).toBeVisible();
  storage.mockRestore();
  logged.mockRestore();
});
