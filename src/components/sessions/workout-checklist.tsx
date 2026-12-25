import { useState } from "react";
import { useTranslations } from "use-intl";
import { findCurrentSet, resolveSelection } from "@/lib/workouts/current-set";
import { Check, SkipForward } from "lucide-react";
import { SetChecklistRow, type ChecklistSetStatus, type SetChecklistResult } from "@/components/sessions/set-checklist-row";
import { Button } from "@/components/ui/button";
import { ItemGroup } from "@/components/ui/item";
import type { PriorSetValues } from "@/lib/types";

export interface ChecklistExercise {
  id: string;
  exerciseName: string;
  mode: "Reps" | "Duration" | string;
  repsMin?: number | null;
  repsMax?: number | null;
  targetSeconds?: number | null;
  sets: Array<{
    id: string;
    setNumber: number;
    status: ChecklistSetStatus;
    completedAt?: Date | string | null;
    actualReps?: number | null;
    actualSeconds?: number | null;
    externalLoadKg?: number | null;
    rpe?: number | null;
  }>;
}

export interface WorkoutChecklistProps {
  exercises: ChecklistExercise[];
  /** Prior values of the selected set. */
  prior?: PriorSetValues | null;
  /** The athlete's choice. Null follows the Current set. */
  selectedSetId: string | null;
  onSelectSet: (setId: string) => void;
  readOnly?: boolean;
  disabled?: boolean;
  /** Resolves to false when the set was not completed. */
  onCompleteSet?: (setId: string, result: SetChecklistResult) => Promise<boolean>;
  onUncompleteSet?: (setId: string) => void;
  onSkipSet?: (setId: string) => void;
  onSaveSet?: (setId: string, result: SetChecklistResult) => Promise<boolean>;
}

function isExerciseComplete(exercise: ChecklistExercise) {
  return exercise.sets.length > 0 && exercise.sets.every((set) => set.status !== "Pending");
}

function isExerciseSkipped(exercise: ChecklistExercise) {
  return exercise.sets.length > 0 && exercise.sets.every((set) => set.status === "Skipped");
}

function getPreferredSetId(exercise: ChecklistExercise) {
  return exercise.sets.find((set) => set.status === "Pending")?.id ?? exercise.sets[0]?.id ?? null;
}

export function WorkoutChecklist({ exercises, prior, selectedSetId, onSelectSet, readOnly = false, disabled = false, onCompleteSet, onUncompleteSet, onSkipSet, onSaveSet }: WorkoutChecklistProps) {
  const t = useTranslations("workout");
  const rows = exercises.flatMap((exercise) => exercise.sets.map((set) => ({ exercise, set })));
  // Any pending row can be completed once it is selected; the Current set
  // follows the most recently completed exercise occurrence.
  const candidates = rows.map(({ exercise, set }) => ({ id: set.id, exerciseOccurrenceId: exercise.id, status: set.status, completedAt: set.completedAt }));
  const currentId = findCurrentSet(candidates)?.id;
  const selectedId = resolveSelection(candidates, selectedSetId)?.id;
  const selectedExercise = rows.find(({ set }) => set.id === selectedId)?.exercise;
  const [focusSetId, setFocusSetId] = useState<string | null>(null);

  if (rows.length === 0) return <p className="py-8 text-center text-sm text-muted-foreground">{t("noSets")}</p>;

  const selectedSets = selectedExercise?.sets ?? [];
  const selectedComplete = selectedExercise ? isExerciseComplete(selectedExercise) : false;
  const completedSetCount = selectedSets.filter((set) => set.status === "Completed").length;
  const currentSet = selectedSets.find((set) => set.status === "Pending") ?? selectedSets[selectedSets.length - 1];

  const selectRow = (setId: string, focusInput = false) => {
    onSelectSet(setId);
    setFocusSetId(focusInput ? setId : null);
  };

  const completeAndAdvance = async (setId: string, result: SetChecklistResult) => {
    const completion = onCompleteSet!(setId, result);
    const completed = rows.find(({ set }) => set.id === setId);
    // Advance within the completed set's exercise first so focus follows the
    // exercise the athlete is working on; otherwise continue in sequence.
    const sameExercise = rows.find(({ exercise, set }) => exercise.id === completed?.exercise.id && set.id !== setId && set.status === "Pending");
    const index = rows.findIndex(({ set }) => set.id === setId);
    const next = sameExercise ?? [...rows.slice(index + 1), ...rows.slice(0, index)].find(({ set }) => set.status === "Pending");

    // iOS opens the keyboard only while handling the tap, so move on now and
    // come back if the set could not be saved.
    if (next) selectRow(next.set.id, true);
    const saved = await completion;
    if (!saved) selectRow(setId);
    return saved;
  };

  return <div className="flex flex-col gap-4" data-testid="workout-checklist">
    <div
      className="grid w-full gap-2"
      style={{ gridTemplateColumns: `repeat(${exercises.length}, minmax(0, 1fr))` }}
      aria-label={t("exercises")}
    >
      {exercises.map((exercise) => {
        const complete = isExerciseComplete(exercise);
        const skipped = isExerciseSkipped(exercise);
        const selected = exercise.id === selectedExercise?.id;

        return <div
          key={exercise.id}
          data-testid={`exercise-tile-${exercise.id}`}
          className="relative min-w-0"
        >
          <Button
            type="button"
            variant={selected ? "default" : "outline"}
            aria-pressed={selected}
            aria-label={skipped ? t("exerciseSkipped", { name: exercise.exerciseName }) : complete ? t("exerciseComplete", { name: exercise.exerciseName }) : exercise.exerciseName}
            title={exercise.exerciseName}
            onClick={() => {
              const setId = getPreferredSetId(exercise);
              if (setId) selectRow(setId);
            }}
            className="relative aspect-square h-auto w-full min-w-0 flex-col overflow-hidden rounded-lg p-2 text-center"
          >
            <span className="block w-full truncate text-xs" data-exercise-label>
              {exercise.exerciseName}
            </span>
            {complete && <span className="mt-1 inline-flex items-center gap-1 text-xs" data-testid={`exercise-complete-${exercise.id}`}>
              {skipped ? <SkipForward data-icon="inline-start" aria-hidden="true" /> : <Check data-icon="inline-start" aria-hidden="true" />}
              <span className="sr-only">{t(skipped ? "skipped" : "complete")}</span>
            </span>}
          </Button>
        </div>;
      })}
    </div>

    {selectedExercise && <section className="flex flex-col gap-3" aria-labelledby={`exercise-heading-${selectedExercise.id}`}>
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <h3 id={`exercise-heading-${selectedExercise.id}`} className="text-lg font-semibold">{selectedExercise.exerciseName}</h3>
          <p className="text-sm text-muted-foreground">
            {selectedComplete && completedSetCount === 0 ? t("allSetsSkipped") : selectedComplete ? t("setsComplete", { done: completedSetCount, total: selectedSets.length }) : t("setPosition", { number: currentSet?.setNumber ?? 0, total: selectedSets.length })}
          </p>
        </div>
      </div>
      <ItemGroup className="gap-2" aria-labelledby={`exercise-heading-${selectedExercise.id}`}>
        {selectedSets.map((set) => {
          return <SetChecklistRow
            key={set.id}
            setId={set.id}
            exerciseName={selectedExercise.exerciseName}
            setNumber={set.setNumber}
            mode={selectedExercise.mode}
            status={set.status}
            current={set.id === currentId}
            readOnly={readOnly}
            disabled={disabled}
            actualReps={set.actualReps}
            actualSeconds={set.actualSeconds}
            externalLoadKg={set.externalLoadKg}
            rpe={set.rpe}
            prior={set.id === selectedId ? prior : undefined}
            repsMin={selectedExercise.repsMin}
            repsMax={selectedExercise.repsMax}
            targetSeconds={selectedExercise.targetSeconds}
            selected={set.id === selectedId}
            focusInput={set.id === focusSetId}
            onFocusHandled={() => setFocusSetId((focusedSetId) => focusedSetId === set.id ? null : focusedSetId)}
            onSelect={() => selectRow(set.id)}
            onComplete={onCompleteSet ? (result) => completeAndAdvance(set.id, result) : undefined}
            onUncomplete={onUncompleteSet ? () => {
              onUncompleteSet(set.id);
              selectRow(set.id, true);
            } : undefined}
            onSkip={onSkipSet ? () => onSkipSet(set.id) : undefined}
            onSave={onSaveSet ? (result) => onSaveSet(set.id, result) : undefined}
          />;
        })}
      </ItemGroup>
    </section>}
  </div>;
}
