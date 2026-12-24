import { TRPCClientError } from "@trpc/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { LocalWorkoutError } from "@/lib/offline-workouts/local-error";
import { WorkoutTransitionError } from "@/lib/workouts/state-machine";
import en from "@/messages/en.json";
import { blockKey, failureKey } from "./failure-key";

/** An answer of our own API, as the browser receives it. */
const refusal = (
  httpStatus: number,
  code: string,
  domainErrorCode: string | null = null,
  message = "Server English"
) =>
  TRPCClientError.from({
    error: { message, code: -32000, data: { httpStatus, code, domainErrorCode } },
  } as never);

describe("failureKey", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    [404, "WORKOUT_NOT_FOUND", "workoutNotFound"],
    [409, "STALE_REVISION", "workoutChanged"],
    [409, "STALE_CONTROLLER", "otherDevice"],
    [400, "INVALID_TRANSITION", "changeRefused"],
    [400, "START_FAILED", "startFailed"],
    [404, "TEMPLATE_NOT_FOUND", "templateUnavailable"],
    [400, "TEMPLATE_ARCHIVED", "templateArchived"],
    [400, "EMPTY_TEMPLATE", "templateEmpty"],
    [409, "ACTIVE_WORKOUT_EXISTS", "otherWorkoutStarted"],
    [404, "DEVICE_NOT_FOUND", "deviceNotFound"],
    [409, "WORKOUT_ENDED", "workoutEnded"],
    [409, "SAME_DEVICE", "sameDevice"],
    [409, "PENDING_OPERATIONS", "pendingChanges"],
    [409, "DATA_LOSS_CONFIRMATION_REQUIRED", "confirmDataLoss"],
  ])("explains %i %s", (status, code, key) => {
    expect(failureKey(refusal(status, "ANY", code))).toBe(key);
    expect(console.error).not.toHaveBeenCalled();
  });

  it("explains the one server error that is a refusal", () => {
    expect(failureKey(refusal(503, "SERVICE_UNAVAILABLE", "WRITE_BUSY"))).toBe("writeBusy");
    expect(console.error).not.toHaveBeenCalled();
    expect(failureKey(refusal(503, "SERVICE_UNAVAILABLE"))).toBe("unexpected");
  });

  it("explains what this device refused", () => {
    expect(failureKey(new LocalWorkoutError("NOT_LOADED", "x"))).toBe("notLoaded");
    expect(failureKey(new LocalWorkoutError("BLOCKED", "x"))).toBe("readOnly");
    expect(failureKey(new LocalWorkoutError("NOT_CONTROLLING", "x"))).toBe("otherDevice");
    expect(failureKey(new LocalWorkoutError("WRONG_ACCOUNT", "x"))).toBe("wrongAccount");
    expect(failureKey(new LocalWorkoutError("STORAGE", "x"))).toBe("storage");
    expect(failureKey(new WorkoutTransitionError("WORKOUT_ENDED", "x"))).toBe("workoutEnded");
    expect(failureKey(new WorkoutTransitionError("SET_NOT_CURRENT", "x"))).toBe("changeRefused");
  });

  // failure-key.links.test.ts tells an unreachable server from a bad answer.
  it("does not blame the connection for what is no request", () => {
    expect(failureKey(new Error("x"))).toBe("unexpected");
    expect(failureKey(new DOMException("Disk full", "QuotaExceededError"))).toBe("unexpected");
  });

  it("never trusts the code of a server error", () => {
    expect(failureKey(refusal(500, "INTERNAL_SERVER_ERROR", "ECONNREFUSED"))).toBe("unexpected");
    expect(failureKey(refusal(500, "INTERNAL_SERVER_ERROR", "STALE_REVISION"))).toBe("unexpected");
    // The shape of a server error once phase E0a is merged.
    expect(failureKey(refusal(500, "INTERNAL_SERVER_ERROR", null, en.failure.unexpected))).toBe("unexpected");
  });

  it("falls back on the status", () => {
    expect(failureKey(refusal(401, "UNAUTHORIZED"))).toBe("signIn");
    expect(failureKey(refusal(404, "NOT_FOUND"))).toBe("notFound");
    expect(failureKey(refusal(400, "BAD_REQUEST", "constructor"))).toBe("unexpected");
  });

  it("uses the caller's words where one code means different things", () => {
    const overrides = { STALE_CONTROLLER: "controlMoved", NOT_FOUND: "templateUnavailable" } as const;
    expect(failureKey(refusal(409, "CONFLICT", "STALE_CONTROLLER"), { overrides })).toBe("controlMoved");
    expect(failureKey(refusal(404, "NOT_FOUND"), { overrides })).toBe("templateUnavailable");
    expect(failureKey(refusal(400, "BAD_REQUEST", "constructor"), { overrides })).toBe("unexpected");
  });

  it.each([
    ["a server error", refusal(500, "INTERNAL_SERVER_ERROR", "23505", "insert 61.5"),
      { code: "INTERNAL_SERVER_ERROR", httpStatus: 500, domainErrorCode: "23505" }],
    ["bad data", z.object({ sets: z.array(z.object({ load: z.number() })) }).safeParse({ sets: [{ load: "61.5" }] }).error,
      { name: "ZodError", issues: [{ code: "invalid_type", path: ["sets", 0, "load"] }] }],
    ["another error", new DOMException("Disk full", "QuotaExceededError"),
      { name: "QuotaExceededError", message: "Disk full" }],
    ["no error at all", undefined, { name: undefined, message: undefined }],
  ])("logs a small record of %s", (_name, error, record) => {
    expect(failureKey(error, { fallback: "storage" })).toBe("storage");
    expect(vi.mocked(console.error).mock.calls).toStrictEqual([[record]]);
  });

  it("keeps the English sentence for an unknown failure", () => {
    expect(en.failure.unexpected).toBe("Something went wrong. Please try again.");
  });
});

describe("blockKey", () => {
  const block = (kind: "stale" | "rejected", code: string) => ({ kind, code, message: "x" });
  it.each([
    ["stale", "STALE_REVISION", "blockedStale"],
    // The kind decides, whatever the code.
    ["stale", "WORKOUT_NOT_FOUND", "blockedStale"],
    ["rejected", "WORKOUT_NOT_FOUND", "blockedNotFound"],
    ["rejected", "INVALID_TRANSITION", "blockedInvalid"],
    // Stored by older versions of the app.
    ["rejected", "CONFLICT", "blockedStale"],
    ["rejected", "NETWORK_ERROR", "blockedUnsent"],
    ["rejected", "UNKNOWN_ERROR", "blockedUnsent"],
    ["rejected", "VALIDATION_ERROR", "blockedInvalid"],
    ["rejected", "NOT_FOUND", "blockedNotFound"],
    ["rejected", "BAD_REQUEST", "blocked"],
    ["rejected", "REJECTED", "blocked"],
    ["rejected", "constructor", "blocked"],
  ] as const)("explains a %s block with %s", (kind, code, key) => {
    expect(blockKey(block(kind, code))).toBe(key);
  });
});
