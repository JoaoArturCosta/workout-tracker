import { TRPCClientError } from "@trpc/client";
import type { TRPC_ERROR_CODE_KEY } from "@trpc/server";
import { ZodError } from "zod";

import { NoAnswerError } from "@/lib/no-answer";
import {
  LocalWorkoutError,
  type LocalErrorCode,
} from "@/lib/offline-workouts/local-error";
import type { Block } from "@/lib/offline-workouts/models";
import {
  WorkoutTransitionError,
  type WorkoutTransitionErrorCode,
} from "@/lib/workouts/state-machine";
import type en from "@/messages/en.json";
import type { AccountDeletedError } from "@/server/account/session-check";
import type { AccessError } from "@/server/coaching/access";
import type { CoachingError } from "@/server/coaching/relationships";
import type { ExerciseError } from "@/server/exercises/service";
import type { TemplateError } from "@/server/templates/service";
import type { WorkoutCommandErrorCode } from "@/server/workouts/command-service";
import type { ControllerErrorCode } from "@/server/workouts/controller-service";
import type { StartWorkoutErrorCode } from "@/server/workouts/start-workout";

/** A message in the `failure` namespace. */
export type FailureKey = keyof typeof en.failure;

/**
 * Every `domainErrorCode` of the server. Add a module's own type here, so that
 * a code without a sentence does not compile. server-codes.test.ts finds the
 * codes that no type covers.
 */
type ServerErrorCode =
  | StartWorkoutErrorCode
  | ControllerErrorCode
  | WorkoutCommandErrorCode
  | TemplateError["code"]
  | ExerciseError["code"]
  | AccessError["code"]
  | CoachingError["code"]
  | AccountDeletedError["code"];

type DeviceErrorCode = LocalErrorCode | WorkoutTransitionErrorCode;

/** Another sentence for a code that means something else to one caller. */
export type FailureOverrides = Partial<
  Record<ServerErrorCode | DeviceErrorCode | TRPC_ERROR_CODE_KEY, FailureKey>
>;

const LOCAL_CODES: Record<DeviceErrorCode, FailureKey> = {
  NOT_LOADED: "notLoaded",
  BLOCKED: "readOnly",
  NOT_CONTROLLING: "otherDevice",
  WRONG_ACCOUNT: "wrongAccount",
  STORAGE: "storage",
  WORKOUT_ENDED: "workoutEnded",
  SET_NOT_FOUND: "changeRefused",
  SET_NOT_CURRENT: "changeRefused",
  SET_NOT_SKIPPED: "changeRefused",
  SET_NOT_COMPLETED: "changeRefused",
  RESULT_MODE_MISMATCH: "changeRefused",
  FINAL_SET_REQUIRES_FINISH: "changeRefused",
  FINISH_REQUIRES_FINAL_SET: "changeRefused",
};

export const SERVER_CODES: Record<ServerErrorCode, FailureKey> = {
  WORKOUT_NOT_FOUND: "workoutNotFound",
  WORKOUT_ENDED: "workoutEnded",
  STALE_REVISION: "workoutChanged",
  STALE_CONTROLLER: "otherDevice",
  INVALID_TRANSITION: "changeRefused",
  START_FAILED: "startFailed",
  TEMPLATE_NOT_FOUND: "templateUnavailable",
  TEMPLATE_ARCHIVED: "templateArchived",
  TEMPLATE_COACHED: "templateCoached",
  TEMPLATE_NOT_COACHED: "templateNotCoached",
  TEMPLATE_CHANGED: "templateChanged",
  EXERCISE_REPEATED: "exerciseRepeated",
  EXERCISE_NOT_AVAILABLE: "exerciseNotAvailable",
  EXERCISE_NOT_FOUND: "exerciseNotFound",
  EXERCISE_IN_USE: "exerciseInUse",
  EMPTY_TEMPLATE: "templateEmpty",
  ACTIVE_WORKOUT_EXISTS: "otherWorkoutStarted",
  DEVICE_NOT_FOUND: "deviceNotFound",
  SAME_DEVICE: "sameDevice",
  PENDING_OPERATIONS: "pendingChanges",
  DATA_LOSS_CONFIRMATION_REQUIRED: "confirmDataLoss",
  WRITE_BUSY: "writeBusy",
  COACH_HAS_CLIENTS: "coachHasClients",
  ACCOUNT_DELETED: "accountDeleted",
  NOT_A_COACH: "notACoach",
  CLIENT_NOT_FOUND: "clientNotFound",
  OWN_INVITE: "ownInvite",
  INVITE_FOR_ANOTHER_ACCOUNT: "inviteForAnother",
  HAS_COACH: "hasCoach",
  FORMER_CLIENT: "formerClient",
  RELATIONSHIP_NOT_FOUND: "coachingNotFound",
  INVITE_NOT_VALID: "inviteNotValid",
  INVITE_EXPIRED: "inviteExpired",
  INVITE_STATE_CHANGED: "inviteStateChanged",
  INVITE_CHANGED: "inviteChanged",
  CHECKIN_DAY_FIXED: "checkinDayFixed",
  TARGETS_WEEK_PASSED: "targetsWeekPassed",
  CHECKIN_DAY_NOT_OPEN: "checkinDayNotOpen",
  CHECKIN_WEEK_NOT_OPEN: "checkinWeekNotOpen",
  CHECKIN_WEEK_INCOMPLETE: "checkinWeekIncomplete",
  WEEK_REVIEWED: "weekReviewed",
  WEEK_NOT_THEIRS: "weekNotTheirs",
  WEEK_NOT_ENDED: "weekNotEnded",
  WEEK_CHANGED: "weekChanged",
  REVIEW_CHANGED: "reviewChanged",
};

/** Phones hold blocks written by older versions, so no code may leave. */
const BLOCK_CODES: Partial<
  Record<
    | ServerErrorCode
    | TRPC_ERROR_CODE_KEY
    | "VALIDATION_ERROR"
    | "NETWORK_ERROR"
    | "UNKNOWN_ERROR",
    FailureKey
  >
> = {
  WORKOUT_NOT_FOUND: "blockedNotFound",
  NOT_FOUND: "blockedNotFound",
  INVALID_TRANSITION: "blockedInvalid",
  VALIDATION_ERROR: "blockedInvalid",
  CONFLICT: "blockedStale",
  NETWORK_ERROR: "blockedUnsent",
  UNKNOWN_ERROR: "blockedUnsent",
};

/** Not `keys[code]`: "constructor" is no code. */
const lookUp = (
  keys: Record<string, FailureKey | undefined>,
  code: string | null | undefined
) => (code && Object.hasOwn(keys, code) ? keys[code] : undefined);

export interface FailureOptions {
  /** Shown when nothing better is known. */
  fallback?: FailureKey;
  overrides?: FailureOverrides;
}

/** `data` is set only when our own API answered. */
interface ApiError {
  data?: {
    httpStatus?: number;
    code?: string;
    domainErrorCode?: string | null;
  } | null;
}

/**
 * What may be logged of an error. Never the object: a tRPC error holds every
 * answer of its batch, and its message can hold SQL, so both can hold health
 * data.
 */
function describe(error: unknown) {
  if (error instanceof TRPCClientError) {
    const { code, httpStatus, domainErrorCode } = (error as ApiError).data ?? {};
    return { code, httpStatus, domainErrorCode };
  }
  if (error instanceof ZodError) {
    const issues = error.issues.map(({ code, path }) => ({ code, path }));
    return { name: error.name, issues };
  }
  const { name, message } = Object(error) as Partial<Error>;
  return { name, message };
}

function explain(
  error: unknown,
  overrides: FailureOverrides
): FailureKey | undefined {
  if (
    error instanceof LocalWorkoutError ||
    error instanceof WorkoutTransitionError
  ) {
    return lookUp(overrides, error.code) ?? LOCAL_CODES[error.code];
  }
  if (!(error instanceof TRPCClientError)) return undefined;

  const { data } = error as ApiError;
  const status = data?.httpStatus;
  if (status === undefined) {
    // Any other cause means that something answered, such as a gateway that gave
    // up, but not in the shape of our API.
    return error.cause instanceof NoAnswerError ? "unreachable" : undefined;
  }
  // The code of a server error can be the database driver's. Only a refusal is a 503.
  if (status >= 500 && status !== 503) return undefined;
  return (
    lookUp(overrides, data?.domainErrorCode) ??
    lookUp(SERVER_CODES, data?.domainErrorCode) ??
    lookUp(overrides, data?.code) ??
    (status === 401 ? "signIn" : status === 404 ? "notFound" : undefined)
  );
}

/**
 * The message that explains a failure. Never the error's own text, which is
 * English and can hold SQL. What has no message is logged.
 */
export function failureKey(
  error: unknown,
  { fallback = "unexpected", overrides = {} }: FailureOptions = {}
): FailureKey {
  const key = explain(error, overrides);
  if (!key) console.error(describe(error));
  return key ?? fallback;
}

/** The message that explains why the server refuses a change made here. */
export const blockKey = ({ kind, code }: Block): FailureKey =>
  kind === "stale" ? "blockedStale" : (lookUp(BLOCK_CODES, code) ?? "blocked");
