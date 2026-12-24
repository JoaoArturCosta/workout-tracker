import { useState } from "react";
import { Bell, BellRing, CheckCircle2, Loader2 } from "lucide-react";
import { useTranslations } from "use-intl";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { fingerprintWorker } from "./worker-fingerprint";

export type AlertSetupState = "NeedsInstall" | "NeedsSetup" | "Ready";

interface AlertSetupCardProps {
  state: AlertSetupState;
  publicVapidKey: string;
  onSaveSubscription(input: {
    endpoint: string;
    p256dh: string;
    auth: string;
    installed: boolean;
    workerVersion: string;
  }): Promise<{ subscriptionId: string }>;
  onRunReadiness(subscriptionId: string): Promise<"Ready" | "Failed" | "Expired">;
  onSkip(): void;
}

type FailureReason =
  | "unsupported"
  | "denied"
  | "incomplete"
  | "expired"
  | "sendFailed";

/** A failure with a message of its own. Any other error gets the general one. */
class SetupFailure extends Error {
  constructor(readonly reason: FailureReason) {
    super(reason);
  }
}

export function AlertSetupCard({
  state,
  publicVapidKey,
  onSaveSubscription,
  onRunReadiness,
  onSkip,
}: AlertSetupCardProps) {
  const t = useTranslations("alertSetup");
  const [localState, setLocalState] = useState(state);
  const [isWorking, setIsWorking] = useState(false);
  const [notice, setNotice] = useState<
    `failed.${FailureReason | "unknown"}` | "keepOpen"
  >();

  if (localState === "Ready") {
    return (
      <Card className="border-green-300 bg-green-50">
        <CardContent className="flex items-center gap-3 p-4 text-green-950">
          <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
          <div>
            <p className="font-medium">{t("ready")}</p>
            <p className="text-sm">{t("readyBody")}</p>
          </div>
        </CardContent>
      </Card>
    );
  }

  const runSetup = async () => {
    setIsWorking(true);
    setNotice(undefined);
    try {
      const subscription = await subscribeToPush(publicVapidKey);
      const saved = await onSaveSubscription({
        ...subscription,
        installed: isStandalone(),
      });
      const result = await onRunReadiness(saved.subscriptionId);
      if (result !== "Ready") {
        throw new SetupFailure(
          result === "Expired" ? "expired" : "sendFailed"
        );
      }
      setLocalState("Ready");
    } catch (error) {
      const reason = error instanceof SetupFailure ? error.reason : "unknown";
      if (reason === "unknown") console.error(error);
      setNotice(`failed.${reason}`);
    } finally {
      setIsWorking(false);
    }
  };

  const skip = () => {
    onSkip();
    setNotice("keepOpen");
  };

  return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <BellRing className="h-5 w-5" aria-hidden="true" />
            {t("title")}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {localState === "NeedsInstall" ? (
            <p className="text-sm">{t("install")}</p>
          ) : (
            <p className="text-sm text-muted-foreground">
              {t("body")}
            </p>
          )}

          {notice && (
            <p role="alert" className="text-sm text-destructive">
              {t(notice)}
            </p>
          )}

          <div className="flex flex-wrap gap-2">
            {localState !== "NeedsInstall" && (
              <Button onClick={runSetup} disabled={isWorking}>
                {isWorking ? (
                  <Loader2
                    className="mr-2 h-4 w-4 animate-spin"
                    aria-hidden="true"
                  />
                ) : (
                  <Bell className="mr-2 h-4 w-4" aria-hidden="true" />
                )}
                {isWorking ? t("testing") : t("setUp")}
              </Button>
            )}
            <Button variant="ghost" onClick={skip} disabled={isWorking}>
              {t("skip")}
            </Button>
          </div>
        </CardContent>
      </Card>
  );
}

async function subscribeToPush(publicVapidKey: string): Promise<{
  endpoint: string;
  p256dh: string;
  auth: string;
  workerVersion: string;
}> {
  if (
    typeof window === "undefined" ||
    !("serviceWorker" in navigator) ||
    !("PushManager" in window) ||
    !("Notification" in window)
  ) {
    throw new SetupFailure("unsupported");
  }

  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    throw new SetupFailure("denied");
  }

  const registration = await navigator.serviceWorker.ready;
  const existing = await registration.pushManager.getSubscription();
  // Setup runs only when alerts do not work yet, so a subscription left from
  // before may be the reason. If it cannot be removed, subscribing returns it.
  await existing?.unsubscribe().catch(() => false);
  const subscription = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: decodeBase64Url(publicVapidKey),
  });
  const json = subscription.toJSON();
  const p256dh = json.keys?.p256dh;
  const auth = json.keys?.auth;
  if (!json.endpoint || !p256dh || !auth) {
    throw new SetupFailure("incomplete");
  }

  return {
    endpoint: json.endpoint,
    p256dh,
    auth,
    workerVersion: await fingerprintWorker(registration),
  };
}

function decodeBase64Url(value: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (value.length % 4)) % 4);
  const base64 = (value + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let index = 0; index < raw.length; index += 1) {
    bytes[index] = raw.charCodeAt(index);
  }
  return bytes;
}

function isStandalone(): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    Boolean(
      (navigator as Navigator & { standalone?: boolean }).standalone
    )
  );
}
