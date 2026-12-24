import { MoreHorizontal } from "lucide-react";

import { Button, buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useConfirm } from "@/components/ui/confirm";

export interface WorkoutActionsProps {
  canUndo?: boolean;
  canRestore?: boolean;
  disabled?: boolean;
  onRestore?: () => void;
  onUndo?: () => void;
  onSkipRest?: () => void;
  onEnd?: () => void;
  onDiscard?: () => void;
  onDeviceControl?: () => void;
}

export function WorkoutActions({ canUndo = false, canRestore = false, disabled = false, onRestore, onUndo, onSkipRest, onEnd, onDiscard, onDeviceControl }: WorkoutActionsProps) {
  const confirm = useConfirm();
  // Returns nothing, so the menu closes before the question opens.
  const askFirst = (question: Parameters<typeof confirm>[0], action: () => void) => () => {
    void confirm(question).then((yes) => { if (yes) action(); });
  };
  const hasWorkoutOptions = Boolean(onDeviceControl || onEnd || onDiscard);

  return (
    <div className="flex flex-wrap gap-2" data-testid="workout-actions">
      {canRestore && onRestore && <Button variant="outline" onClick={onRestore} disabled={disabled}>Restore set</Button>}
      {canUndo && onUndo && <Button variant="outline" onClick={onUndo} disabled={disabled}>Undo last completion</Button>}
      {onSkipRest && <Button variant="outline" onClick={onSkipRest} disabled={disabled}>Skip rest</Button>}
      {hasWorkoutOptions && (
        <DropdownMenu>
          <DropdownMenuTrigger className={buttonVariants({ variant: "outline", size: "icon" })} aria-label="Workout options" disabled={disabled}>
            <MoreHorizontal />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {onDeviceControl && <DropdownMenuItem onSelect={onDeviceControl} disabled={disabled}>Device control</DropdownMenuItem>}
            {onEnd && (
              <DropdownMenuItem onSelect={askFirst({ title: "Complete this workout now?", description: "Unfinished sets will be skipped.", confirmLabel: "Complete" }, onEnd)} disabled={disabled}>
                Complete
              </DropdownMenuItem>
            )}
            {onDiscard && (
              <DropdownMenuItem destructive onSelect={askFirst({ title: "Discard this workout?", description: "Its results will not count.", confirmLabel: "Discard", destructive: true }, onDiscard)} disabled={disabled}>
                Discard
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}
