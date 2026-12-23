"use client";

import { useState } from "react";
import { Settings2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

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
  devicesError?: string | null;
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

const nameOf = (device: KnownDevice | undefined) =>
  device?.label ?? "Unnamed device";

function lastSeen(at: Date | string): string {
  const minutes = Math.floor((Date.now() - new Date(at).getTime()) / 60_000);
  if (minutes < 1) return "Opened just now";
  if (minutes < 60) return `Opened ${minutes} min ago`;
  if (minutes < 24 * 60) return `Opened ${Math.floor(minutes / 60)} h ago`;
  return `Opened ${new Date(at).toLocaleDateString()}`;
}

export function ControllerControls({ deviceId, devices, devicesError, controllerState, controllerDeviceId, controllerEpoch, acknowledgedRevision, pendingOperationCount, onHandoff, onReplaceLostDevice, open, onOpenChange, hideTrigger = false, disabled = false }: ControllerControlsProps) {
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
      {!hideTrigger && <DialogTrigger asChild>
        <Button variant="outline" size="sm" data-testid="controller-controls-trigger">
          <Settings2 data-icon="inline-start" />
          Device control
        </Button>
      </DialogTrigger>}
      <DialogContent data-testid="controller-controls">
        <DialogHeader>
          <div className="flex items-center gap-2">
            <DialogTitle>Device control</DialogTitle>
            <Badge variant={controlling ? "default" : "secondary"}>{controllerState}</Badge>
          </div>
          <DialogDescription>
            {controlling
              ? "Hand off this workout to another device."
              : "This workout is controlled by another device. Changes stay read-only here."}
          </DialogDescription>
        </DialogHeader>
        {controlling ? (
          <div className="grid gap-3">
            {!others && <p className="text-sm text-muted-foreground" role={devicesError ? "alert" : "status"}>{devicesError ?? "Looking for your devices…"}</p>}
            {others && others.length > 0 && <ul className="grid gap-2" aria-label="Your other devices">
              {others.map((device) => <li key={device.deviceId} className="flex items-center justify-between gap-3 rounded-lg border p-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{nameOf(device)}</p>
                  <p className="text-xs text-muted-foreground">{lastSeen(device.lastSeenAt)}</p>
                </div>
                <Button variant="outline" size="sm" disabled={disabled} aria-label={`Hand off to ${nameOf(device)}`} onClick={() => onHandoff(device.deviceId)}>Hand off</Button>
              </li>)}
            </ul>}
            {others && <p className="text-xs text-muted-foreground">{others.length > 0 ? "Not listed? Open this workout on that device." : "Open this workout on the other device and it appears here."}</p>}
          </div>
        ) : (
          <div className="grid gap-2">
            {controllerDeviceId && <p className="text-xs text-muted-foreground">Controlled by {nameOf(controller)}</p>}
            <Button variant="destructive" disabled={disabled} onClick={onReplaceLostDevice}>Replace lost device</Button>
          </div>
        )}
        <p className="text-xs text-muted-foreground">Controller epoch {controllerEpoch} · revision {acknowledgedRevision} · {pendingOperationCount} pending changes</p>
      </DialogContent>
    </Dialog>
  );
}
