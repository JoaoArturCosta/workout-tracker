// @vitest-environment node
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

import { describe, expect, it, vi } from "vitest";

import { ALERT_WORKER } from "../../build/service-worker-plugin";

interface Reported {
  event: string;
  alertId: string;
  attemptNonce?: string;
}

/** Runs the file that devices get, not its source. */
function startWorker({
  fetch,
  showNotification = async () => {},
}: {
  fetch: (report: Reported) => Promise<unknown>;
  showNotification?: () => Promise<void>;
}) {
  const listeners = new Map<string, (event: unknown) => void>();
  const show = vi.fn(showNotification);
  runInNewContext(readFileSync(`public/${ALERT_WORKER}`, "utf8"), {
    registration: { showNotification: show },
    clients: {},
    addEventListener: (type: string, listener: (event: unknown) => void) =>
      listeners.set(type, listener),
    fetch: (_url: string, init: { body: string }) =>
      fetch(JSON.parse(init.body) as Reported),
  });
  return {
    show,
    push(payload: unknown) {
      let done: Promise<unknown> | undefined;
      listeners.get("push")!({
        data: { json: () => payload },
        waitUntil: (promise: Promise<unknown>) => (done = promise),
      });
      return done;
    },
  };
}

const test = {
  version: 1,
  kind: "readiness-test",
  alertId: "alert-1",
  attemptNonce: "nonce-1",
  deepLink: "/sessions",
};
const rest = {
  version: 1,
  kind: "rest-finished",
  alertId: "rest-1",
  sessionId: "session-1",
  currentSetId: "set-1",
  dueAt: "2026-07-27T12:00:00.000Z",
  deepLink: "/sessions/session-1?set=set-1",
  exerciseLabel: "Row",
  setPosition: "Set 2 of 3",
  target: { mode: "Reps", repsMin: 8, repsMax: 10 },
};

describe("alert worker", () => {
  it("shows the alert and reports it while an earlier report hangs", async () => {
    const reports: Reported[] = [];
    const worker = startWorker({
      fetch: (report) => {
        reports.push(report);
        return report.event === "WorkerReceived"
          ? new Promise(() => {})
          : Promise.resolve();
      },
    });

    void worker.push(rest);
    expect(worker.show).toHaveBeenCalledWith(
      "Rest finished",
      expect.objectContaining({
        body: "Row · Set 2 of 3 · 8–10 reps",
        tag: "rest-rest-1",
      })
    );
    await vi.waitFor(() =>
      expect(reports.map(({ event }) => event)).toEqual([
        "WorkerReceived",
        "ShowResolved",
      ])
    );
  });

  it("stays awake until both reports are sent, even if one fails", async () => {
    const sent: Reported[] = [];
    const worker = startWorker({
      fetch: async (report) => {
        if (report.event === "WorkerReceived") throw new TypeError("offline");
        await new Promise((resolve) => setTimeout(resolve, 5));
        sent.push(report);
      },
    });

    await worker.push(test);
    expect(sent).toEqual([
      expect.objectContaining({
        event: "ShowResolved",
        alertId: "alert-1",
        attemptNonce: "nonce-1",
      }),
    ]);
  });

  it("reports an alert that the device refused to show", async () => {
    const events: string[] = [];
    const worker = startWorker({
      fetch: async ({ event }) => events.push(event),
      showNotification: () => Promise.reject(new TypeError("denied")),
    });

    await worker.push(test);
    expect(events).toEqual(["WorkerReceived", "ShowFailed"]);
  });
});
