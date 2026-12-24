import { TRPCClientError } from "@trpc/client";
import { ZodError } from "zod";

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

/** A message in the `failure` namespace. */
export type FailureKey = keyof typeof en.failure;

const LOCAL_CODES: Record<
  LocalErrorCode | WorkoutTransitionErrorCode,
  FailureKey
> = {
  NOT_LOADED: "notLoaded",
  BLOCKED: "readOnly",
  NOT_CONTROLLING: "otherDevice",
  WRONG_ACCOUNT: "wrongAccount",
  WORKOUT_ENDED: "workoutEnded",
  SET_NOT_FOUND: "changeRefused",
  SET_NOT_CURRENT: "changeRefused",
  SET_NOT_SKIPPED: "changeRefused",
  SET_NOT_COMPLETED: "changeRefused",
  RESULT_MODE_MISMATCH: "changeRefused",
  FINAL_SET_REQUIRES_FINISH: "changeRefused",
  FINISH_REQUIRES_FINAL_SET: "changeRefused",
};

/** The `domainErrorCode`s of the server that a person can act on. */
const SERVER_CODES: Record<string, FailureKey> = {
  WORKOUT_NOT_FOUND: "workoutNotFound",
  WORKOUT_ENDED: "workoutEnded",
  STALE_REVISION: "workoutChanged",
  STALE_CONTROLLER: "otherDevice",
  INVALID_TRANSITION: "changeRefused",
  TEMPLATE_NOT_FOUND: "templateUnavailable",
  TEMPLATE_ARCHIVED: "templateArchived",
  EMPTY_TEMPLATE: "templateEmpty",
  ACTIVE_WORKOUT_EXISTS: "otherWorkoutStarted",
  DEVICE_NOT_FOUND: "deviceNotFound",
  SAME_DEVICE: "sameDevice",
  PENDING_OPERATIONS: "pendingChanges",
  DATA_LOSS_CONFIRMATION_REQUIRED: "confirmDataLoss",
};

/** Phones hold blocks written by older versions, so no code may leave. */
const BLOCK_CODES: Record<string, FailureKey> = {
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

interface FailureOptions {
  /** Shown when nothing better is known. */
  fallback?: FailureKey;
  /** By domain code or tRPC code, where it means something else here. */
  overrides?: Record<string, FailureKey>;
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
  overrides: Record<string, FailureKey>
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
    // Something answered, such as a gateway that gave up, but not in JSON. The
    // client drops the status of such an answer.
    return error.cause instanceof SyntaxError ? undefined : "unreachable";
  }
  // The code of a server error can be the database driver's.
  if (status >= 500) return undefined;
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
