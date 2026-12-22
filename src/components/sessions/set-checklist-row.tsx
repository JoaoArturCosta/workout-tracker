"use client";

import { useEffect, useRef, useState } from "react";
import { MoreHorizontal } from "lucide-react";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Item, ItemActions, ItemContent, ItemDescription, ItemFooter, ItemMedia, ItemTitle } from "@/components/ui/item";
import type { PriorSetValues } from "@/lib/types";

export type ChecklistSetStatus = "Pending" | "Completed" | "Skipped" | string;

export interface SetChecklistResult {
  externalLoadKg: number;
  actualReps?: number;
  actualSeconds?: number;
  rpe: number | null;
}

export interface SetChecklistRowProps {
  setId: string;
  exerciseName: string;
  setNumber: number;
  mode: "Reps" | "Duration" | string;
  status: ChecklistSetStatus;
  current: boolean;
  selected?: boolean;
  readOnly?: boolean;
  actualReps?: number | null;
  actualSeconds?: number | null;
  externalLoadKg?: number | null;
  rpe?: number | null;
  prior?: PriorSetValues | null;
  repsMin?: number | null;
  repsMax?: number | null;
  targetSeconds?: number | null;
  disabled?: boolean;
  focusInput?: boolean;
  /** Resolves to false when the set was not completed. */
  onComplete?: (result: SetChecklistResult) => Promise<boolean>;
  onUncomplete?: () => void;
  onFocusHandled?: () => void;
  onSkip?: () => void;
  /** Resolves to false when the result was not saved. */
  onSave?: (result: SetChecklistResult) => Promise<boolean>;
  onSelect?: () => void;
}

interface DraftValues {
  load: string;
  actual: string;
  effort: string;
}

/** What the athlete typed over the saved or prior values, and its save. */
type Draft =
  | { type: "clean" }
  | { type: "editing" | "submitting"; values: DraftValues };

export function SetChecklistRow({
  setId,
  exerciseName,
  setNumber,
  mode,
  status,
  current,
  selected = false,
  readOnly = false,
  actualReps,
  actualSeconds,
  externalLoadKg,
  rpe,
  prior,
  repsMin,
  repsMax,
  targetSeconds,
  disabled = false,
  focusInput = false,
  onComplete,
  onUncomplete,
  onFocusHandled,
  onSkip,
  onSelect,
  onSave,
}: SetChecklistRowProps) {
  const completed = status === "Completed";
  const skipped = status === "Skipped";
  const value = mode === "Duration" ? actualSeconds : actualReps;
  const target = mode === "Duration" ? (targetSeconds ? `${targetSeconds}s` : "") : repsMin && repsMax ? `${repsMin}-${repsMax}` : "";
  const hasOwnResult = completed || value != null;
  const priorLoad = !hasOwnResult ? prior?.externalLoadKg : undefined;
  const priorValue = !hasOwnResult ? (mode === "Duration" ? prior?.actualSeconds : prior?.actualReps) : undefined;
  const priorEffort = !hasOwnResult ? prior?.rpe : undefined;
  const [draft, setDraft] = useState<Draft>({ type: "clean" });
  const { load, actual, effort } =
    draft.type === "clean"
      ? {
          load: String(hasOwnResult ? externalLoadKg ?? 0 : priorLoad ?? externalLoadKg ?? 0),
          actual: String(value ?? priorValue ?? ""),
          effort: String(hasOwnResult ? rpe ?? "" : priorEffort ?? rpe ?? ""),
        }
      : draft.values;
  const togglingCompletionRef = useRef(false);
  const loadInputRef = useRef<HTMLInputElement>(null);
  const actualValueInputRef = useRef<HTMLInputElement>(null);
  // Editing follows selection. Pending sets complete only through the checkbox
  // or the second input's keyboard action; completed results save on blur.
  const editable = !readOnly && selected;

  useEffect(() => {
    if (!selected || !focusInput) return;
    loadInputRef.current?.focus();
    onFocusHandled?.();
  }, [focusInput, onFocusHandled, selected]);

  const edit = (change: Partial<DraftValues>) =>
    setDraft({ type: "editing", values: { load, actual, effort, ...change } });

  const readResult = (): SetChecklistResult | null => {
    const loadValue = Number(load);
    const parsed = Number(actual);
    if (!Number.isFinite(loadValue) || loadValue < 0 || loadValue > 1000 || load.trim() === "" || actual.trim() === "" || !Number.isInteger(parsed) || parsed < 1 || (mode === "Duration" ? parsed > 3600 : parsed > 100)) return null;

    const effortValue = effort.trim() === "" ? null : Number(effort);
    if (effortValue != null && (!Number.isInteger(effortValue) || effortValue < 6 || effortValue > 10)) return null;

    return mode === "Duration"
      ? { externalLoadKg: loadValue, actualSeconds: parsed, rpe: effortValue }
      : { externalLoadKg: loadValue, actualReps: parsed, rpe: effortValue };
  };

  const submit = async (save: () => Promise<boolean>) => {
    const values = { load, actual, effort };
    const submitting: Draft = { type: "submitting", values };
    setDraft(submitting);
    const saved = await save().catch(() => false);
    // Keep anything typed since, and keep a failed save so it can be retried.
    setDraft((now) =>
      now !== submitting ? now : saved ? { type: "clean" } : { type: "editing", values }
    );
  };

  const saveOnBlur = () => {
    if (!completed || togglingCompletionRef.current || !onSave || draft.type !== "editing") return;
    const result = readResult();
    if (result) void submit(() => onSave(result));
  };

  const complete = () => {
    if (!onComplete || draft.type === "submitting") return;
    const result = readResult();
    if (!result) {
      onSelect?.();
      window.setTimeout(() => (actual.trim() === "" ? actualValueInputRef : loadInputRef).current?.focus(), 0);
      return;
    }

    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    void submit(() => onComplete(result));
  };

  const selectAndFocus = () => {
    onSelect?.();
    window.setTimeout(() => loadInputRef.current?.focus(), 0);
  };

  return (
    <Item
      variant="outline"
      size="sm"
      className={cn(
        "gap-3 rounded-lg p-3",
        current && "border-primary bg-primary/5",
        selected && "ring-2 ring-primary ring-offset-1",
        completed && "bg-muted/50",
        skipped && "bg-muted/40",
      )}
      data-testid={`set-row-${setNumber}`}
      data-selected={selected ? "true" : undefined}
    >
      <ItemMedia className="size-7">
        {!readOnly && <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-7"
              aria-label={`${exerciseName} set ${setNumber} options`}
              disabled={disabled || !current || completed || skipped || !onSkip}
            >
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuGroup>
              <DropdownMenuItem onSelect={onSkip}>Skip set</DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>}
      </ItemMedia>
      <ItemContent
        className="min-w-0 gap-0"
        role={onSelect ? "button" : undefined}
        tabIndex={onSelect ? 0 : undefined}
        aria-pressed={onSelect ? selected : undefined}
        aria-current={selected ? "true" : undefined}
        onClick={selectAndFocus}
        onKeyDown={(event) => {
          if (!onSelect) return;
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            selectAndFocus();
          }
        }}
      >
        <ItemTitle className="flex-wrap gap-2">
          <span>Set {setNumber}</span>
          <Badge variant="outline">{mode}</Badge>
          {target && <span className="text-xs text-muted-foreground">Target {target}</span>}
        </ItemTitle>
        <ItemDescription>
          {completed ? `${externalLoadKg ?? 0} kg · ${value ?? "—"} ${mode === "Duration" ? "sec" : "reps"}${rpe != null ? ` · RPE ${rpe}` : ""}` : skipped ? "Skipped" : current ? "Current" : "Waiting"}
        </ItemDescription>
      </ItemContent>
      <ItemActions className="ml-auto">
        <Checkbox
          aria-label={`Complete ${exerciseName} set ${setNumber}`}
          checked={completed}
          disabled={disabled || readOnly || skipped || (completed ? !onUncomplete : !onComplete)}
          onPointerDown={() => { togglingCompletionRef.current = true; }}
          onPointerCancel={() => { togglingCompletionRef.current = false; }}
          onCheckedChange={(checked) => {
            if (checked === true) complete();
            if (checked === false) onUncomplete?.();
            togglingCompletionRef.current = false;
          }}
        />
      </ItemActions>
      {editable && <ItemFooter className="pt-1" data-testid="set-inline-editor">
        <FieldGroup className="grid gap-3 sm:grid-cols-3">
          <Field data-disabled={disabled || undefined}>
            <FieldLabel htmlFor={`set-${setId}-external-load`}>Weight</FieldLabel>
            <Input ref={loadInputRef} id={`set-${setId}-external-load`} type="number" inputMode="decimal" enterKeyHint="next" min="0" max="1000" step="0.1" value={load} disabled={disabled} onChange={(event) => edit({ load: event.target.value })} onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              event.preventDefault();
              actualValueInputRef.current?.focus();
            }} onBlur={saveOnBlur} />
          </Field>
          <Field data-disabled={disabled || undefined}>
            <FieldLabel htmlFor={`set-${setId}-actual-value`}>{mode === "Duration" ? "Seconds" : "Reps"}</FieldLabel>
            <Input ref={actualValueInputRef} id={`set-${setId}-actual-value`} type="number" inputMode="numeric" enterKeyHint="done" min="1" max={mode === "Duration" ? 3600 : 100} step="1" value={actual} disabled={disabled} onChange={(event) => edit({ actual: event.target.value })} onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              event.preventDefault();
              // Leaving the field saves a completed set.
              if (completed) event.currentTarget.blur();
              else complete();
            }} onBlur={saveOnBlur} />
          </Field>
          <Field data-disabled={disabled || undefined}>
            <FieldLabel htmlFor={`set-${setId}-rpe`}>RPE</FieldLabel>
            <Input id={`set-${setId}-rpe`} type="number" min="6" max="10" step="1" placeholder="Optional" value={effort} disabled={disabled} onChange={(event) => edit({ effort: event.target.value })} onBlur={saveOnBlur} />
          </Field>
        </FieldGroup>
      </ItemFooter>}
    </Item>
  );
}
