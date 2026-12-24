import { useState } from "react";
import { CircleUserRound } from "lucide-react";

import { WorkoutAlertSetup } from "@/components/push/workout-alert-setup";
import { buttonVariants } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { toast } from "@/components/ui/toast";
import { useDeviceId } from "@/hooks/use-device-id";
import { listUnsyncedWorkouts } from "@/lib/offline-workouts/store";
import { signOut, useSession } from "@/lib/session-client";

/** What belongs to the account and not to a page. Hidden while signed out. */
export function AccountMenu() {
  const { data } = useSession();
  const confirm = useConfirm();
  const deviceId = useDeviceId();
  const [alertsOpen, setAlertsOpen] = useState(false);
  if (!data) return null;
  const { id, name, email } = data.user;

  const leave = async () => {
    // Without local storage there is nothing unsynced to warn about.
    const unsynced = await listUnsyncedWorkouts(id).catch(() => []);
    if (
      unsynced.length > 0 &&
      !(await confirm({
        title: "Sign out with unsynced changes?",
        description:
          "They stay on this device and sync when you sign in here again.",
        confirmLabel: "Sign out",
      }))
    ) {
      return;
    }
    if (!(await signOut())) {
      toast.error("Could not sign out. Check your connection and try again.");
    }
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label="Account"
          className={buttonVariants({ variant: "ghost", size: "sm", className: "shrink-0" })}
        >
          <CircleUserRound className="h-4 w-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="max-w-64">
          <p className="truncate px-2 py-1.5 text-xs text-muted-foreground">
            {name ?? email}
          </p>
          <DropdownMenuItem onSelect={() => setAlertsOpen(true)}>
            Rest alerts
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void leave()}>
            Sign out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={alertsOpen} onOpenChange={setAlertsOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Rest alerts</DialogTitle>
            <DialogDescription>
              Know when a rest ends, also while this app is closed.
            </DialogDescription>
          </DialogHeader>
          {deviceId && (
            <WorkoutAlertSetup
              deviceId={deviceId}
              onSkip={() => setAlertsOpen(false)}
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
