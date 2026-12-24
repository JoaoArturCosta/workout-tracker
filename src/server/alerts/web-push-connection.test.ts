// @vitest-environment node
import { execFileSync } from "node:child_process";
import { createECDH, randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import webPush from "web-push";

import { createWebPushSender, PUSH_LIMIT_MS } from "./web-push";

type Handler = (request: IncomingMessage, response: ServerResponse) => void;

/** The real web-push library and a real server. */
describe("connection to the push service", () => {
  let server: Server;
  let handle: Handler;

  beforeAll(async () => {
    const dir = mkdtempSync(join(tmpdir(), "workout-tracker-push-"));
    const [key, cert] = [join(dir, "key.pem"), join(dir, "cert.pem")];
    execFileSync(
      "openssl",
      `req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=localhost -keyout ${key} -out ${cert}`.split(" "),
      { stdio: "ignore" }
    );
    server = createServer(
      { key: readFileSync(key), cert: readFileSync(cert) },
      (request, response) => handle(request, response)
    );
    rmSync(dir, { recursive: true });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    vi.stubEnv("NODE_TLS_REJECT_UNAUTHORIZED", "0");
  });
  afterEach(() => void vi.useRealTimers());
  afterAll(() => {
    vi.unstubAllEnvs();
    server.closeAllConnections();
    server.close();
  });

  const send = () => {
    const device = createECDH("prime256v1");
    device.generateKeys();
    return createWebPushSender(webPush, {
      subject: "mailto:alerts@example.com",
      ...webPush.generateVAPIDKeys(),
    }).send(
      {
        endpoint: `https://127.0.0.1:${(server.address() as AddressInfo).port}/s`,
        p256dh: device.getPublicKey("base64url"),
        auth: randomBytes(16).toString("base64url"),
      },
      {
        version: 1,
        kind: "readiness-test",
        alertId: randomUUID(),
        attemptNonce: "ready-random-nonce-123456",
        deepLink: "/sessions",
      }
    );
  };

  it.each<[string, Handler]>([
    ["stays silent", () => {}],
    ["never finishes its answer", (_, response) => void response.write("a")],
    [
      "drops the connection during its answer",
      (_, response) =>
        void response.write("a", () => response.socket!.destroy()),
    ],
  ])("ends at the limit when the service %s", async (_, answer) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const closed = new Promise<void>((resolve) => {
      handle = (request, response) => {
        request.socket.on("close", () => resolve());
        answer(request, response);
        setImmediate(() => vi.advanceTimersByTime(PUSH_LIMIT_MS));
      };
    });

    await expect(send()).resolves.toEqual({
      status: "rejected",
      providerReason: "Timeout",
    });
    await closed;
  });

  it("accepts a slow answer that follows an earlier send", async () => {
    // Node would limit a connection that is used again to the time in this
    // header, less one second.
    let answers = 0;
    handle = (_, response) => {
      response.setHeader("Keep-Alive", "timeout=2");
      setTimeout(() => response.writeHead(201).end(), answers++ ? 1_300 : 0);
    };

    const accepted = { status: "accepted", providerStatus: 201 };
    await expect(send()).resolves.toEqual(accepted);
    await expect(send()).resolves.toEqual(accepted);
  });
});
