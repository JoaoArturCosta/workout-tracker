import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { exportLocalWorkout } from "@/lib/offline-workouts/store";
import { SyncConflictDialog } from "./sync-conflict-dialog";

vi.mock("@/lib/offline-workouts/store", () => ({ exportLocalWorkout: vi.fn() }));

const stale = { kind: "stale", code: "STALE_CONTROLLER", message: "Stale" } as const;

describe("SyncConflictDialog", () => {
  beforeEach(() => {
    URL.createObjectURL = vi.fn(() => "blob:copy");
    URL.revokeObjectURL = vi.fn();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const setup = (onUseServerVersion = vi.fn(async () => {}), confirmed = true) => {
    window.confirm = vi.fn(() => confirmed);
    render(<SyncConflictDialog sessionId="workout" block={stale} onUseServerVersion={onUseServerVersion} />);
    return onUseServerVersion;
  };
  const useServer = () => userEvent.click(screen.getByRole("button", { name: "Use server version" }));

  it("changes nothing when the confirm is declined", async () => {
    const onUseServerVersion = setup(undefined, false);
    await useServer();
    expect(onUseServerVersion).not.toHaveBeenCalled();
  });

  it("explains a failure and can be tried again", async () => {
    const onUseServerVersion = setup(vi.fn().mockRejectedValueOnce(new Error("You are offline")).mockResolvedValue(undefined));
    await useServer();
    expect(await screen.findByRole("alert")).toHaveTextContent("You are offline");
    await useServer();
    expect(onUseServerVersion).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("exports without resolving the conflict", async () => {
    vi.mocked(exportLocalWorkout).mockResolvedValue("copy");
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const onUseServerVersion = setup();
    await userEvent.click(screen.getByRole("button", { name: "Export local copy" }));
    expect(click).toHaveBeenCalledOnce();
    expect(onUseServerVersion).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Use server version" })).toBeEnabled();
  });

  it("names the reason when the server refused the change itself", () => {
    render(<SyncConflictDialog sessionId="workout" block={{ kind: "rejected", code: "X", message: "Set not found" }} onUseServerVersion={vi.fn()} />);
    expect(screen.getByText(/Set not found/)).toBeInTheDocument();
  });
});
