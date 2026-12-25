import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type RefObject } from "react";
import { MoreHorizontal } from "lucide-react";
import { useTranslations } from "use-intl";
import { useLocaleChoice } from "@/components/locale-provider";
import { useAfterClick } from "@/hooks/use-after-click";
import { formatDecimal, parseDecimal } from "@/lib/i18n/format";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useSetResult } from "@/components/sessions/use-set-result";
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

/**
 * Only the fields the athlete typed in, as typed. The others keep following
 * the saved or prior values, which can still change.
 */
type Typed = { [field in FieldName]?: string };
type FieldName = "load" | "actual" | "effort";

interface Draft {
  typed: Typed;
  submitting: boolean;
}

const CLEAN: Draft = { typed: {}, submitting: false };

const inRange = (value: number, min: number, max: number) => value >= min && value <= max;

/**
 * Typing replaces a value nobody typed: 10 typed over a prefilled 8 is not 810.
 * The field is selected on focus. If another value takes its place, or the
 * field is pressed again, the browser drops the selection, so select it again.
 * Once something is typed, another press places the caret.
 */
function useReplacedByTyping(ref: RefObject<HTMLInputElement | null>, shown: string, isTyped: boolean) {
  const typedRef = useRef(isTyped);
  const selectUntyped = useCallback(() => {
    if (!typedRef.current && ref.current && ref.current === document.activeElement) ref.current.select();
  }, [ref]);

  useLayoutEffect(() => {
    typedRef.current = isTyped;
    selectUntyped();
  }, [isTyped, selectUntyped, shown]);

  return {
    onFocus: (event: FocusEvent<HTMLInputElement>) => event.currentTarget.select(),
    // Chrome moves the caret when a press on a selection is released, so drop
    // the selection first. Preventing either event breaks the arrows of a number
    // field, and a timer after the release can lose to the first key.
    onMouseDown: () => {
      if (isTyped) return;
      window.getSelection()?.removeAllRanges();
      document.addEventListener("mouseup", selectUntyped, { capture: true, once: true });
    },
  };
}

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
  const { locale } = useLocaleChoice();
  const t = useTranslations("setRow");
  const tMode = useTranslations("workoutMode");
  const describeResult = useSetResult();
  const completed = status === "Completed";
  const skipped = status === "Skipped";
  const value = mode === "Duration" ? actualSeconds : actualReps;
  const target = mode === "Duration" ? (targetSeconds ? t("durationTarget", { seconds: targetSeconds }) : "") : repsMin && repsMax ? t("repsTarget", { min: repsMin, max: repsMax }) : "";
  const hasOwnResult = completed || value != null;
  const priorLoad = !hasOwnResult ? prior?.externalLoadKg : undefined;
  const priorValue = !hasOwnResult ? (mode === "Duration" ? prior?.actualSeconds : prior?.actualReps) : undefined;
  const priorEffort = !hasOwnResult ? prior?.rpe : undefined;
  const [draft, setDraft] = useState(CLEAN);
  const { typed } = draft;
  const untypedLoad = hasOwnResult ? externalLoadKg ?? 0 : priorLoad ?? externalLoadKg ?? 0;
  const load = typed.load ?? formatDecimal(locale, untypedLoad);
  const untypedActual = String(value ?? priorValue ?? "");
  const actual = typed.actual ?? untypedActual;
  const untypedEffort = String(hasOwnResult ? rpe ?? "" : priorEffort ?? rpe ?? "");
  const effort = typed.effort ?? untypedEffort;
  const togglingCompletionRef = useRef(false);
  const loadInputRef = useRef<HTMLInputElement>(null);
  const actualValueInputRef = useRef<HTMLInputElement>(null);
  const effortInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!selected || !focusInput) return;
    loadInputRef.current?.focus();
    onFocusHandled?.();
  }, [focusInput, onFocusHandled, selected]);

  const loadInput = useReplacedByTyping(loadInputRef, load, typed.load !== undefined);
  const actualInput = useReplacedByTyping(actualValueInputRef, actual, typed.actual !== undefined);
  const effortInput = useReplacedByTyping(effortInputRef, effort, typed.effort !== undefined);

  /** The result to save, or null with the fields that hold no valid value. */
  const readResult = (values: Typed): { result: SetChecklistResult | null; refused: FieldName[] } => {
    const loadValue = values.load === undefined ? untypedLoad : parseDecimal(values.load);
    const actualText = values.actual ?? untypedActual;
    const parsed = Number(actualText);
    const effortText = values.effort ?? untypedEffort;
    const effortValue = effortText.trim() === "" ? null : Number(effortText);

    const refused: FieldName[] = [];
    if (loadValue === null || !inRange(loadValue, 0, 1000)) refused.push("load");
    if (actualText.trim() === "" || !Number.isInteger(parsed) || !inRange(parsed, 1, mode === "Duration" ? 3600 : 100)) refused.push("actual");
    if (effortValue !== null && (!Number.isInteger(effortValue) || !inRange(effortValue, 6, 10))) refused.push("effort");
    if (loadValue === null || refused.length > 0) return { result: null, refused };

    return {
      result: mode === "Duration"
        ? { externalLoadKg: loadValue, actualSeconds: parsed, rpe: effortValue }
        : { externalLoadKg: loadValue, actualReps: parsed, rpe: effortValue },
      refused,
    };
  };
  const { result, refused } = readResult(typed);

  // Refused fields the athlete left or tried to complete the set with. They
  // are explained until they are valid, so never while typing a new value.
  const [reported, setReported] = useState<FieldName[]>([]);
  const afterClick = useAfterClick();
  const explained = reported.filter((field) => refused.includes(field));

  // Editing follows selection, but a completed row whose edit was refused stays
  // open: closed, it would look saved. Pending sets complete only while open,
  // through the checkbox or the second input's keyboard action; completed
  // results save on blur.
  const hasRefusedEdit = completed && refused.some((field) => typed[field] !== undefined);
  const editable = !readOnly && (selected || hasRefusedEdit);

  const edit = (field: FieldName, text: string) => {
    const next = { ...typed, [field]: text };
    const stillRefused = readResult(next).refused;
    setReported(explained.filter((name) => stillRefused.includes(name)));
    setDraft({ typed: next, submitting: false });
  };

  const submit = async (save: () => Promise<boolean>) => {
    const submitting: Draft = { typed, submitting: true };
    setDraft(submitting);
    const saved = await save().catch(() => false);
    // Keep anything typed since, and keep a failed save so it can be retried.
    setDraft((now) =>
      now !== submitting ? now : saved ? CLEAN : { typed, submitting: false }
    );
  };

  const leave = (field: FieldName) => {
    if (togglingCompletionRef.current) return;
    if (typed[field] !== undefined && refused.includes(field)) {
      afterClick(() => setReported((now) => [...now, field]));
    }
    if (!completed || !onSave || draft.submitting || Object.keys(typed).length === 0) return;
    if (result) void submit(() => onSave(result));
  };

  const selectAndFocus = () => {
    onSelect?.();
    window.setTimeout(() => loadInputRef.current?.focus(), 0);
  };

  const complete = () => {
    if (!onComplete || draft.submitting) return;
    // A closed row shows no numbers and has no prior values to complete with.
    if (!selected) return selectAndFocus();
    if (!result) {
      const inputs = { load: loadInputRef, actual: actualValueInputRef, effort: effortInputRef };
      setReported(refused);
      onSelect?.();
      window.setTimeout(() => inputs[refused[0]].current?.focus(), 0);
      return;
    }

    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    void submit(() => onComplete(result));
  };

  // A press released elsewhere never toggles, so the release ends it too. Not
  // pointerup: in a tap, the field loses focus after that, before mouseup.
  const pressCheckbox = () => {
    togglingCompletionRef.current = true;
    document.addEventListener("mouseup", () => window.setTimeout(() => { togglingCompletionRef.current = false; }, 0), { once: true });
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
          <DropdownMenuTrigger
            className={buttonVariants({ variant: "ghost", size: "icon", className: "size-7" })}
            aria-label={t("options", { exercise: exerciseName, number: setNumber })}
            disabled={disabled || !current || completed || skipped || !onSkip}
          >
            <MoreHorizontal />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuGroup>
              <DropdownMenuItem onSelect={onSkip}>{t("skip")}</DropdownMenuItem>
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
          <span>{t("title", { number: setNumber })}</span>
          <Badge variant="outline">{tMode(mode === "Duration" ? "Duration" : "Reps")}</Badge>
          {target && <span className="text-xs text-muted-foreground">{target}</span>}
        </ItemTitle>
        <ItemDescription>
          {completed ? describeResult({ mode, externalLoadKg, value, rpe }) : t(skipped ? "skipped" : current ? "current" : "waiting")}
        </ItemDescription>
      </ItemContent>
      <ItemActions className="ml-auto">
        <Checkbox
          aria-label={t("complete", { exercise: exerciseName, number: setNumber })}
          checked={completed}
          disabled={disabled || readOnly || skipped || (completed ? !onUncomplete : !onComplete)}
          onPointerDown={pressCheckbox}
          onPointerCancel={() => { togglingCompletionRef.current = false; }}
          onCheckedChange={(checked) => {
            if (checked === true) complete();
            if (checked === false) onUncomplete?.();
            togglingCompletionRef.current = false;
          }}
        />
      </ItemActions>
      {editable && <ItemFooter className="pt-1" data-testid="set-inline-editor">
        <div className="grid w-full gap-3 sm:grid-cols-3" onFocus={() => { if (!selected) onSelect?.(); }}>
          <Field disabled={disabled} invalid={explained.includes("load")}>
            <FieldLabel htmlFor={`set-${setId}-external-load`}>{t("load")}</FieldLabel>
            <Input ref={loadInputRef} id={`set-${setId}-external-load`} type="text" inputMode="decimal" autoComplete="off" enterKeyHint="next" value={load} disabled={disabled} {...loadInput} onChange={(event) => edit("load", event.target.value)} onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              event.preventDefault();
              actualValueInputRef.current?.focus();
            }} onBlur={() => leave("load")} />
            <FieldError>{t("loadRefused")}</FieldError>
          </Field>
          <Field disabled={disabled} invalid={explained.includes("actual")}>
            <FieldLabel htmlFor={`set-${setId}-actual-value`}>{t(mode === "Duration" ? "seconds" : "reps")}</FieldLabel>
            <Input ref={actualValueInputRef} id={`set-${setId}-actual-value`} type="number" inputMode="numeric" enterKeyHint="done" min="1" max={mode === "Duration" ? 3600 : 100} step="1" value={actual} disabled={disabled} {...actualInput} onChange={(event) => edit("actual", event.target.value)} onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              event.preventDefault();
              // Leaving the field saves a completed set.
              if (completed) event.currentTarget.blur();
              else complete();
            }} onBlur={() => leave("actual")} />
            <FieldError>{t(mode === "Duration" ? "secondsRefused" : "repsRefused")}</FieldError>
          </Field>
          <Field disabled={disabled} invalid={explained.includes("effort")}>
            <FieldLabel htmlFor={`set-${setId}-rpe`}>{t("rpe")}</FieldLabel>
            <Input ref={effortInputRef} id={`set-${setId}-rpe`} type="number" min="6" max="10" step="1" placeholder={t("optional")} value={effort} disabled={disabled} {...effortInput} onChange={(event) => edit("effort", event.target.value)} onBlur={() => leave("effort")} />
            <FieldError>{t("rpeRefused")}</FieldError>
          </Field>
        </div>
      </ItemFooter>}
    </Item>
  );
}
