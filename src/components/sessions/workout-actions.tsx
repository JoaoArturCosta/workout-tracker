import { MoreHorizontal } from "lucide-react";
import { useTranslations } from "use-intl";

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
  const t = useTranslations("workoutActions");
  const confirm = useConfirm();
  // Returns nothing, so the menu closes before the question opens.
  const askFirst = (question: Parameters<typeof confirm>[0], action: () => void) => () => {
    void confirm(question).then((yes) => { if (yes) action(); });
  };
  const hasWorkoutOptions = Boolean(onDeviceControl || onEnd || onDiscard);

  return (
    <div className="flex flex-wrap gap-2" data-testid="workout-actions">
      {canRestore && onRestore && <Button variant="outline" onClick={onRestore} disabled={disabled}>{t("restoreSet")}</Button>}
      {canUndo && onUndo && <Button variant="outline" onClick={onUndo} disabled={disabled}>{t("undo")}</Button>}
      {onSkipRest && <Button variant="outline" onClick={onSkipRest} disabled={disabled}>{t("skipRest")}</Button>}
      {hasWorkoutOptions && (
        <DropdownMenu>
          <DropdownMenuTrigger className={buttonVariants({ variant: "outline", size: "icon" })} aria-label={t("options")} disabled={disabled}>
            <MoreHorizontal />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {onDeviceControl && <DropdownMenuItem onSelect={onDeviceControl} disabled={disabled}>{t("deviceControl")}</DropdownMenuItem>}
            {onEnd && (
              <DropdownMenuItem onSelect={askFirst({ title: t("completeTitle"), description: t("completeBody"), confirmLabel: t("complete") }, onEnd)} disabled={disabled}>
                {t("complete")}
              </DropdownMenuItem>
            )}
            {onDiscard && (
              <DropdownMenuItem destructive onSelect={askFirst({ title: t("discardTitle"), description: t("discardBody"), confirmLabel: t("discard"), destructive: true }, onDiscard)} disabled={disabled}>
                {t("discard")}
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}
