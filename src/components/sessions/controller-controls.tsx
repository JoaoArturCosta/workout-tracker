import { useState } from "react";
import { Settings2 } from "lucide-react";
import { useTranslations } from "use-intl";
import { useLocaleChoice } from "@/components/locale-provider";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { formatDate } from "@/lib/i18n/format";

export interface KnownDevice {
  deviceId: string;
  label: string | null;
  lastSeenAt: Date | string;
}

export interface ControllerControlsProps {
  /** Null until this device's storage was read. */
  deviceId: string | null;
  /** The account's devices, most recent first. Undefined until loaded. */
  devices: KnownDevice[] | undefined;
  /** Why hand-off is unavailable. Shown instead of the devices. */
  devicesError?: "offline" | "signedOut" | "failed" | null;
  controllerState: "Controlling" | "ReadOnly";
  controllerDeviceId: string | null;
  controllerEpoch: number;
  acknowledgedRevision: number;
  pendingOperationCount: number;
  onHandoff: (nextDeviceId: string) => void;
  onReplaceLostDevice: () => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  hideTrigger?: boolean;
  disabled?: boolean;
}

export function ControllerControls({ deviceId, devices, devicesError, controllerState, controllerDeviceId, controllerEpoch, acknowledgedRevision, pendingOperationCount, onHandoff, onReplaceLostDevice, open, onOpenChange, hideTrigger = false, disabled = false }: ControllerControlsProps) {
  const t = useTranslations("deviceControl");
  const { locale } = useLocaleChoice();
  const nameOf = (device: KnownDevice) => device.label ?? t("unnamed");
  const lastSeen = (at: Date | string) => {
    const minutes = Math.floor((Date.now() - new Date(at).getTime()) / 60_000);
    if (minutes < 1) return t("seenNow");
    if (minutes < 60) return t("seenMinutes", { minutes });
    if (minutes < 24 * 60) return t("seenHours", { hours: Math.floor(minutes / 60) });
    return t("seenOn", { date: formatDate(locale, new Date(at)) });
  };
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const controlling = controllerState === "Controlling";
  const others = devicesError ? undefined : devices?.filter((device) => device.deviceId !== deviceId);
  const controller = devices?.find((device) => device.deviceId === controllerDeviceId);
  const dialogOpen = open ?? uncontrolledOpen;
  const setDialogOpen = (nextOpen: boolean) => {
    if (open === undefined) setUncontrolledOpen(nextOpen);
    onOpenChange?.(nextOpen);
  };

  return (
    <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
      {!hideTrigger && <DialogTrigger className={buttonVariants({ variant: "outline", size: "sm" })} data-testid="controller-controls-trigger">
        <Settings2 data-icon="inline-start" />
        {t("title")}
      </DialogTrigger>}
      <DialogContent data-testid="controller-controls">
        <DialogHeader>
          <div className="flex flex-wrap items-center gap-2 pr-6">
            <DialogTitle>{t("title")}</DialogTitle>
            <Badge variant={controlling ? "default" : "secondary"}>{t(controlling ? "controlling" : "readOnly")}</Badge>
          </div>
          <DialogDescription>
            {t(controlling ? "controllingBody" : "readOnlyBody")}
          </DialogDescription>
        </DialogHeader>
        {controlling ? (
          <div className="grid min-w-0 gap-3">
            {!others && <p className="text-sm text-muted-foreground" role={devicesError ? "alert" : "status"}>{devicesError ? t(`unavailable.${devicesError}`) : t("looking")}</p>}
            {others && others.length > 0 && <ul className="grid min-w-0 gap-2" aria-label={t("devices")}>
              {others.map((device) => <li key={device.deviceId} className="flex min-w-0 items-center justify-between gap-3 rounded-lg border p-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{nameOf(device)}</p>
                  <p className="text-xs text-muted-foreground">{lastSeen(device.lastSeenAt)}</p>
                </div>
                <Button variant="outline" size="sm" disabled={disabled} aria-label={t("handOffTo", { name: nameOf(device) })} onClick={() => onHandoff(device.deviceId)}>{t("handOff")}</Button>
              </li>)}
            </ul>}
            {others && <p className="text-xs text-muted-foreground">{t(others.length > 0 ? "notListed" : "openThere")}</p>}
          </div>
        ) : (
          <div className="grid gap-2">
            {controller && <p className="text-xs text-muted-foreground">{t("controlledBy", { name: nameOf(controller) })}</p>}
            <Button variant="destructive" disabled={disabled} onClick={onReplaceLostDevice}>{t("replace")}</Button>
          </div>
        )}
        <p className="text-xs text-muted-foreground">{t("details", { epoch: controllerEpoch, revision: acknowledgedRevision, count: pendingOperationCount })}</p>
      </DialogContent>
    </Dialog>
  );
}
