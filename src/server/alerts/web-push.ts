import type {
  RequestOptions,
  SendResult,
  PushSubscription as WebPushSubscription,
} from "web-push";

import {
  pushPayloadSchema,
  restAlertPayloadSchema,
  type PushPayload,
  type RestAlertPayload,
} from "./contracts";

export interface PushSubscription {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface PushTransport {
  sendNotification(
    subscription: WebPushSubscription,
    payload: string,
    options: RequestOptions
  ): Promise<SendResult>;
}

export interface VapidConfig {
  subject: string;
  publicKey: string;
  privateKey: string;
}

export type PushSendResult =
  | { status: "accepted"; providerStatus: number }
  | { status: "expired"; providerStatus: 404 | 410 }
  | {
      status: "rejected";
      providerStatus?: number;
      providerReason?: string;
    };

export interface PushProviderDetail {
  providerStatus?: number;
  providerReason?: string;
}

/**
 * Sending a rest alert locks its rest, and saving the next set waits for that
 * lock. A push service normally answers well within a second.
 */
export const PUSH_LIMIT_MS = 5_000;

interface RestDisplayInput {
  alertId: string;
  sessionId: string;
  currentSetId: string;
  dueAt: Date;
  exerciseLabel: string;
  setNumber: number;
  setCount: number;
  mode: "Reps" | "Duration";
  repsMin?: number;
  repsMax?: number;
  targetSeconds?: number;
}

export function buildRestAlertPayload(
  input: RestDisplayInput
): RestAlertPayload {
  const target =
    input.mode === "Reps"
      ? {
          mode: "Reps" as const,
          repsMin: input.repsMin,
          repsMax: input.repsMax,
        }
      : {
          mode: "Duration" as const,
          targetSeconds: input.targetSeconds,
        };

  return restAlertPayloadSchema.parse({
    version: 1,
    kind: "rest-finished",
    alertId: input.alertId,
    sessionId: input.sessionId,
    currentSetId: input.currentSetId,
    dueAt: input.dueAt.toISOString(),
    deepLink: `/sessions/${input.sessionId}?set=${input.currentSetId}`,
    exerciseLabel: input.exerciseLabel,
    setPosition: `Set ${input.setNumber} of ${input.setCount}`,
    target,
  });
}

export function createWebPushSender(
  transport: PushTransport,
  vapid: VapidConfig
) {
  return {
    async send(
      subscription: PushSubscription,
      unsafePayload: PushPayload
    ): Promise<PushSendResult> {
      const payload = pushPayloadSchema.parse(unsafePayload);

      try {
        const response = await withinLimit(
          transport.sendNotification(
            {
              endpoint: subscription.endpoint,
              keys: {
                p256dh: subscription.p256dh,
                auth: subscription.auth,
              },
            },
            JSON.stringify(payload),
            {
              TTL: 60,
              urgency: "high",
              vapidDetails: vapid,
              // Closes a silent connection.
              timeout: PUSH_LIMIT_MS,
            }
          )
        );

        return {
          status: "accepted",
          providerStatus: response.statusCode,
        };
      } catch (error) {
        const providerStatus = readStatusCode(error);
        if (providerStatus === 404 || providerStatus === 410) {
          return { status: "expired", providerStatus };
        }
        const providerReason = readProviderReason(error) ?? readErrorCode(error);
        return {
          status: "rejected",
          ...(providerStatus === undefined ? {} : { providerStatus }),
          ...(providerReason === undefined ? {} : { providerReason }),
        };
      }
    },
  };
}

export function getPushProviderDetail(
  result: PushSendResult
): PushProviderDetail | null {
  const detail: PushProviderDetail = {
    ...(result.providerStatus === undefined
      ? {}
      : { providerStatus: result.providerStatus }),
    ...(result.status === "rejected" && result.providerReason
      ? { providerReason: result.providerReason }
      : {}),
  };
  return Object.keys(detail).length === 0 ? null : detail;
}

/**
 * web-push's own timeout is not enough: it starts again with every byte, and a
 * connection lost during the answer leaves its promise open.
 */
async function withinLimit<T>(sending: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(Object.assign(new Error("No answer"), { code: "Timeout" })),
      PUSH_LIMIT_MS
    );
  });
  try {
    return await Promise.race([sending, limit]);
  } finally {
    clearTimeout(timer);
  }
}

/** Why there was no answer, such as `ECONNREFUSED`. */
function readErrorCode(error: unknown): string | undefined {
  return typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "string" &&
    /^[A-Za-z][A-Za-z0-9_]{0,99}$/.test(error.code)
    ? error.code
    : undefined;
}

function readStatusCode(error: unknown): number | undefined {
  if (
    typeof error === "object" &&
    error !== null &&
    "statusCode" in error &&
    typeof error.statusCode === "number"
  ) {
    return error.statusCode;
  }
  return undefined;
}

function readProviderReason(error: unknown): string | undefined {
  if (
    typeof error !== "object" ||
    error === null ||
    !("body" in error) ||
    typeof error.body !== "string"
  ) {
    return undefined;
  }

  try {
    const body: unknown = JSON.parse(error.body);
    if (
      typeof body === "object" &&
      body !== null &&
      "reason" in body &&
      typeof body.reason === "string" &&
      /^[A-Za-z][A-Za-z0-9_-]{0,99}$/.test(body.reason)
    ) {
      return body.reason;
    }
  } catch {
    return undefined;
  }
  return undefined;
}
