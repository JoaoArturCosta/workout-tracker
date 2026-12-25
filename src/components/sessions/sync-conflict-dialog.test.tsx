import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TRPCClientError } from "@trpc/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { NoAnswerError } from "@/lib/no-answer";
import { exportLocalWorkout } from "@/lib/offline-workouts/store";
import { ConfirmHost } from "@/components/ui/confirm";
import { Marked, render, untranslatedText } from "@/test/locale";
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

  const setup = (onUseServerVersion = vi.fn(async () => {})) => {
    render(<><SyncConflictDialog sessionId="workout" block={stale} onUseServerVersion={onUseServerVersion} /><ConfirmHost /></>);
    return onUseServerVersion;
  };
  const useServer = async (answer = "Use server version") => {
    await userEvent.click(screen.getByRole("button", { name: "Use server version" }));
    const question = await screen.findByRole("alertdialog");
    await userEvent.click(within(question).getByRole("button", { name: answer }));
  };

  it("changes nothing when the confirm is declined", async () => {
    const onUseServerVersion = setup();
    await useServer("Cancel");
    expect(onUseServerVersion).not.toHaveBeenCalled();
  });

  it("explains a failure and can be tried again", async () => {
    const onUseServerVersion = setup(vi.fn().mockRejectedValueOnce(TRPCClientError.from(new NoAnswerError(new TypeError("Failed to fetch")))).mockResolvedValue(undefined));
    await useServer();
    expect(await screen.findByRole("alert")).toHaveTextContent("Can't reach the server. Try again when connected.");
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

  it("says that storage failed when the copy cannot be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(exportLocalWorkout).mockRejectedValue(new DOMException("Disk full", "QuotaExceededError"));
    setup();
    await userEvent.click(screen.getByRole("button", { name: "Export local copy" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Unable to use offline storage.");
  });

  it.each([
    [stale, "The server rejected an offline change, because this workout was changed from another device."],
    [{ kind: "rejected", code: "WORKOUT_NOT_FOUND", message: "x" }, "The server rejected an offline change: Workout not found."],
    [{ kind: "rejected", code: "BAD_REQUEST", message: "x" }, "The server rejected an offline change."],
    [null, "The server keeps failing to save a change made here. This device will keep trying."],
  ] as const)("explains the block %o", (block, sentence) => {
    render(<SyncConflictDialog sessionId="workout" block={block} onUseServerVersion={vi.fn()} />);
    expect(screen.getByText(`${sentence} Review or export the local copy before using the server version.`)).toBeVisible();
  });

  it("has no text outside the messages, in its question and failure too", async () => {
    const fail = vi.fn().mockRejectedValue(TRPCClientError.from(new NoAnswerError(new TypeError("Failed to fetch"))));
    render(<><SyncConflictDialog sessionId="workout" block={null} onUseServerVersion={fail} /><ConfirmHost /></>, { wrapper: Marked });
    expect(untranslatedText()).toEqual([]);
    await userEvent.click(screen.getByRole("button", { name: "⟦Use server version⟧" }));
    const question = await screen.findByRole("alertdialog", { name: "⟦Use the server version?⟧" });
    expect(untranslatedText()).toEqual([]);
    await userEvent.click(within(question).getByRole("button", { name: "⟦Use server version⟧" }));
    await screen.findByRole("alert");
    expect(untranslatedText()).toEqual([]);
  });
});
