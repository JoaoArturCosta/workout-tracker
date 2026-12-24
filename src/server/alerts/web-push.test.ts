import { afterEach, describe, expect, it, vi } from "vitest";

import {
  buildRestAlertPayload,
  createWebPushSender,
  getPushProviderDetail,
  PUSH_LIMIT_MS,
  type PushTransport,
} from "./web-push";

describe("Web Push", () => {
  it("sends a short-lived, high-priority rest alert", async () => {
    const sendNotification = vi.fn().mockResolvedValue({
      statusCode: 201,
      headers: {},
      body: "",
    });
    const transport: PushTransport = { sendNotification };
    const sender = createWebPushSender(transport, {
      subject: "mailto:alerts@example.com",
      publicKey: "public",
      privateKey: "private",
    });
    const payload = buildRestAlertPayload({
      alertId: "f3d8f90a-cc85-41f2-aaed-b97830f8dbd0",
      sessionId: "e523a2fa-c062-4f82-a9ce-6f6076438395",
      currentSetId: "7678c33e-5316-470e-90bd-ef7c2a6895da",
      dueAt: new Date("2026-07-27T12:00:00.000Z"),
      exerciseLabel: "Bench press",
      setNumber: 2,
      setCount: 3,
      mode: "Reps",
      repsMin: 8,
      repsMax: 10,
    });

    const result = await sender.send(
      {
        endpoint: "https://push.example/subscription",
        p256dh: "p256dh",
        auth: "auth",
      },
      payload
    );

    expect(result).toEqual({ status: "accepted", providerStatus: 201 });
    expect(sendNotification).toHaveBeenCalledOnce();
    const [, encodedPayload, options] = sendNotification.mock.calls[0];
    expect(JSON.parse(encodedPayload)).toEqual(payload);
    expect(options).toMatchObject({
      TTL: 60,
      urgency: "high",
      vapidDetails: {
        subject: "mailto:alerts@example.com",
        publicKey: "public",
        privateKey: "private",
      },
    });
    expect(options).not.toHaveProperty("topic");
  });

  it.each([404, 410])(
    "marks a subscription expired on push status %s",
    async (statusCode) => {
      const transport: PushTransport = {
        sendNotification: vi.fn().mockRejectedValue({ statusCode }),
      };
      const sender = createWebPushSender(transport, {
        subject: "mailto:alerts@example.com",
        publicKey: "public",
        privateKey: "private",
      });

      await expect(
        sender.send(
          {
            endpoint: "https://push.example/subscription",
            p256dh: "p256dh",
            auth: "auth",
          },
          {
            version: 1,
            kind: "readiness-test",
            alertId: "f3d8f90a-cc85-41f2-aaed-b97830f8dbd0",
            attemptNonce: "ready-random-nonce-123456",
            deepLink: "/sessions",
          }
        )
      ).resolves.toEqual({ status: "expired", providerStatus: statusCode });
    }
  );

  it("keeps only Apple's safe rejection reason", async () => {
    const transport: PushTransport = {
      sendNotification: vi.fn().mockRejectedValue({
        statusCode: 400,
        body: JSON.stringify({
          reason: "BadWebPushRequest",
          diagnostic: "do not persist raw provider data",
        }),
        endpoint: "https://web.push.apple.com/private-subscription",
      }),
    };
    const sender = createWebPushSender(transport, {
      subject: "mailto:alerts@example.com",
      publicKey: "public",
      privateKey: "private",
    });

    const result = await sender.send(
        {
          endpoint: "https://web.push.apple.com/private-subscription",
          p256dh: "p256dh",
          auth: "auth",
        },
        {
          version: 1,
          kind: "readiness-test",
          alertId: "f3d8f90a-cc85-41f2-aaed-b97830f8dbd0",
          attemptNonce: "ready-random-nonce-123456",
          deepLink: "/sessions",
        }
      );
    expect(result).toEqual({
      status: "rejected",
      providerStatus: 400,
      providerReason: "BadWebPushRequest",
    });
    expect(getPushProviderDetail(result)).toEqual({
      providerStatus: 400,
      providerReason: "BadWebPushRequest",
    });
  });

  it.each([
    "not-json",
    JSON.stringify({}),
    JSON.stringify({ reason: 400 }),
    JSON.stringify({ reason: "Bad request\nprivate diagnostic" }),
    JSON.stringify({ reason: "A".repeat(101) }),
  ])("drops an unsafe provider body %#", async (body) => {
    const transport: PushTransport = {
      sendNotification: vi.fn().mockRejectedValue({
        statusCode: 400,
        body,
      }),
    };
    const sender = createWebPushSender(transport, {
      subject: "mailto:alerts@example.com",
      publicKey: "public",
      privateKey: "private",
    });

    const result = await sender.send(
        {
          endpoint: "https://web.push.apple.com/private-subscription",
          p256dh: "p256dh",
          auth: "auth",
        },
        {
          version: 1,
          kind: "readiness-test",
          alertId: "f3d8f90a-cc85-41f2-aaed-b97830f8dbd0",
          attemptNonce: "ready-random-nonce-123456",
          deepLink: "/sessions",
        }
      );
    expect(result).toEqual({ status: "rejected", providerStatus: 400 });
    expect(getPushProviderDetail(result)).toEqual({ providerStatus: 400 });
  });

  describe("without an answer from the push service", () => {
    afterEach(() => void vi.useRealTimers());

    const send = (sendNotification: PushTransport["sendNotification"]) =>
      createWebPushSender(
        { sendNotification },
        {
          subject: "mailto:alerts@example.com",
          publicKey: "public",
          privateKey: "private",
        }
      ).send(
        { endpoint: "https://push.example/s", p256dh: "p256dh", auth: "auth" },
        {
          version: 1,
          kind: "readiness-test",
          alertId: "f3d8f90a-cc85-41f2-aaed-b97830f8dbd0",
          attemptNonce: "ready-random-nonce-123456",
          deepLink: "/sessions",
        }
      );

    it("gives up, because the next set waits for it", async () => {
      vi.useFakeTimers();
      const settled = vi.fn();
      const result = send(() => new Promise(() => {}));
      void result.then(settled);

      await vi.advanceTimersByTimeAsync(PUSH_LIMIT_MS - 1);
      expect(settled).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);

      await expect(result).resolves.toEqual({
        status: "rejected",
        providerReason: "Timeout",
      });
    });

    it("records why the connection failed", async () => {
      const refused = Object.assign(
        new Error("connect ECONNREFUSED 17.0.0.1:443"),
        { code: "ECONNREFUSED" }
      );
      await expect(
        send(vi.fn().mockRejectedValue(refused))
      ).resolves.toEqual({
        status: "rejected",
        providerReason: "ECONNREFUSED",
      });
    });
  });
});
