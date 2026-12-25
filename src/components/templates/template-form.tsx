import { useRef, useState } from "react";
import { type FieldPath, useFieldArray, useForm, type UseFormRegisterReturn } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowDown, ArrowUp, Dumbbell, Plus, Trash2 } from "lucide-react";
import { useTranslations } from "use-intl";
import { z } from "zod";

import {
  ExerciseSelectionDialog,
  type ExerciseList,
} from "@/components/templates/exercise-selection-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { useAfterClick } from "@/hooks/use-after-click";
import { failureKey, type FailureKey } from "@/lib/i18n/failure-key";
import { parseInteger } from "@/lib/i18n/format";
import {
  CreateTemplateExerciseSchema,
  CreateWorkoutTemplateSchema,
  TEMPLATE_NAME_MAX,
  type WorkoutMode,
} from "@/lib/schemas";

// The server's own rules, so nothing passes here that it then refuses.
const TemplateValuesSchema = CreateWorkoutTemplateSchema.pick({
  name: true,
  dayNumber: true,
}).extend({ exercises: z.array(CreateTemplateExerciseSchema) });

export type TemplateFormValues = z.output<typeof TemplateValuesSchema>;

/** The smallest and the largest number that each field takes. */
const LIMITS = {
  sets: [1, 20],
  repsMin: [1, 100],
  repsMax: [1, 100],
  targetSeconds: [1, 3600],
  restTimeSeconds: [0, 3600],
  rpeTarget: [6, 10],
} as const;
type NumberName = keyof typeof LIMITS;
const NUMBERS = Object.keys(LIMITS) as NumberName[];

/** The numbers stay as they were typed, so that a wrong one can be corrected. */
type Row = { exerciseId: string; mode: WorkoutMode } & Record<NumberName, string>;
interface FormText {
  name: string;
  dayNumber: number;
  exercises: Row[];
}

const eachNumber = <T,>(read: (name: NumberName) => T) =>
  Object.fromEntries(NUMBERS.map((name) => [name, read(name)])) as Record<NumberName, T>;

/** An empty field has no value. What is no whole number is one that every rule refuses. */
const readNumber = (text: string) =>
  text.trim() === "" ? null : (parseInteger(text) ?? NaN);

const FormSchema = z
  .custom<FormText>()
  .transform(({ exercises, ...template }) => ({
    ...template,
    exercises: exercises.map((row, orderIndex) => ({
      exerciseId: row.exerciseId,
      mode: row.mode,
      orderIndex,
      ...eachNumber((name) => readNumber(row[name])),
    })),
  }))
  .pipe(TemplateValuesSchema);

interface StoredTemplate {
  name: string;
  dayNumber: number;
  template_exercises: ({ exerciseId: string; mode: WorkoutMode } & Record<
    NumberName,
    number | null
  >)[];
}

/** What the form starts with, for a template that is stored already. */
export const valuesOf = ({
  name,
  dayNumber,
  template_exercises: rows,
}: StoredTemplate): TemplateFormValues => ({
  name,
  dayNumber,
  exercises: rows.map((row, orderIndex) => ({
    exerciseId: row.exerciseId,
    orderIndex,
    sets: row.sets ?? 3,
    mode: row.mode,
    repsMin: row.repsMin,
    repsMax: row.repsMax,
    targetSeconds: row.targetSeconds,
    rpeTarget: row.rpeTarget,
    restTimeSeconds: row.restTimeSeconds ?? 120,
  })),
});

/** The names that a stored template brings, for as long as the list is not there. */
export const exercisesOf = (template: {
  template_exercises: { exercise: { id: string; name: string } | null }[];
}) => template.template_exercises.flatMap(({ exercise }) => exercise ?? []);

const DAYS = [1, 2, 3, 4, 5, 6, 7];
const MODES = ["Reps", "Duration"] as const;

interface TemplateFormProps {
  /** Read once. A later change does not replace what is being typed. */
  initial: TemplateFormValues;
  /** What the exercise dialog offers. */
  exercises: ExerciseList;
  /** Those of the template so far. The list may not have arrived, or lack one. */
  named?: { id: string; name: string }[];
  submitLabel: string;
  /** After a refusal the form keeps what was typed, and says why. */
  onSave: (values: TemplateFormValues) => Promise<unknown>;
}

/**
 * The first answer. The form keeps the values it started from when its template is read
 * again, so a save must name the version of those and not of a later answer.
 */
export function useOpened<T>(answer: T | undefined) {
  const [opened, setOpened] = useState(answer);
  if (opened === undefined && answer !== undefined) setOpened(answer);
  return opened;
}

export function TemplateForm({
  initial,
  exercises,
  named = [],
  submitLabel,
  onSave,
}: TemplateFormProps) {
  const t = useTranslations("templateEditor");
  const tMode = useTranslations("workoutMode");
  const tFailure = useTranslations("failure");
  const {
    register,
    control,
    handleSubmit,
    watch,
    setValue,
    getValues,
    getFieldState,
    trigger,
    formState: { errors, isSubmitting },
  } = useForm<FormText, unknown, TemplateFormValues>({
    resolver: zodResolver(FormSchema),
    // `field` below decides when a refusal is explained and when it goes.
    reValidateMode: "onSubmit",
    defaultValues: {
      ...initial,
      exercises: initial.exercises.map((row) => ({
        ...row,
        ...eachNumber((name) => String(row[name] ?? "")),
      })),
    },
  });
  const { fields, append, remove, move } = useFieldArray({ control, name: "exercises" });
  const [known, setKnown] = useState(named);
  const [failure, setFailure] = useState<FailureKey | null>(null);

  const nameOf = (id: string) =>
    [...(exercises.data ?? []), ...known].find((exercise) => exercise.id === id)?.name ??
    t("unnamedExercise");

  const addExercise = (exercise: { id: string; name: string }) => {
    setKnown((now) => [...now, exercise]);
    append({
      exerciseId: exercise.id,
      mode: "Reps",
      sets: "3",
      repsMin: "8",
      repsMax: "12",
      targetSeconds: "",
      rpeTarget: "",
      restTimeSeconds: "120",
    });
  };

  const setMode = (index: number, mode: WorkoutMode) => {
    setValue(`exercises.${index}.mode`, mode);
    const unused = mode === "Reps" ? (["targetSeconds"] as const) : (["repsMin", "repsMax"] as const);
    for (const name of unused) setValue(`exercises.${index}.${name}`, "");
  };

  // A refusal is explained when its field is left, never while a value is being
  // typed, and it goes as soon as the value is right.
  const typedIn = useRef<FieldPath<FormText> | null>(null);
  const afterClick = useAfterClick();
  const field = (name: FieldPath<FormText>, other?: FieldPath<FormText>) =>
    register(name, {
      onChange: () => {
        typedIn.current = name;
        for (const one of [name, other]) {
          if (one && getFieldState(one).error) void trigger(one);
        }
      },
      onBlur: () => {
        if (typedIn.current !== name) return;
        typedIn.current = null;
        afterClick(() => void trigger(name));
      },
    });

  const numberField = (index: number, name: NumberName) => {
    const path = `exercises.${index}.${name}` as const;
    const [min, max] = LIMITS[name];
    const error = errors.exercises?.[index]?.[name];
    const isOrder =
      name === "repsMax" && error?.type === "custom" && getValues(path).trim() !== "";
    return (
      <NumberField
        id={`exercises-${index}-${name}`}
        label={t(name)}
        input={field(path, name === "repsMin" ? `exercises.${index}.repsMax` : undefined)}
        error={
          error &&
          (isOrder
            ? t("repsOrder")
            : t(name === "rpeTarget" ? "optionalNumberRefused" : "numberRefused", { min, max }))
        }
      />
    );
  };

  const save = handleSubmit(async (values) => {
    setFailure(null);
    try {
      await onSave(values);
    } catch (error) {
      setFailure(failureKey(error));
    }
  });

  return (
    <form className="min-w-0 space-y-6" noValidate onSubmit={save}>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="template-name">{t("name")}</Label>
          <Input
            id="template-name"
            autoComplete="off"
            aria-invalid={!!errors.name}
            aria-describedby={errors.name && "template-name-error"}
            {...field("name")}
          />
          {errors.name && (
            <p id="template-name-error" className="text-sm text-destructive">
              {errors.name.type === "too_big"
                ? t("nameTooLong", { max: TEMPLATE_NAME_MAX })
                : t("nameMissing")}
            </p>
          )}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="template-day">{t("dayLabel")}</Label>
          <Select
            id="template-day"
            options={DAYS.map((day) => ({ value: String(day), label: t("day", { day }) }))}
            value={String(watch("dayNumber"))}
            onValueChange={(value) => setValue("dayNumber", Number(value))}
          />
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">{t("exercises")}</h2>
        <ExerciseSelectionDialog
          trigger={
            <Button type="button" variant="outline">
              <Plus className="h-4 w-4" />
              {t("addExercise")}
            </Button>
          }
          exercises={exercises}
          onExerciseSelect={addExercise}
        />
      </div>
      {fields.length === 0 && (
        <Card className="border-dashed">
          <CardContent className="p-8 text-center text-sm text-muted-foreground">
            <Dumbbell className="mx-auto mb-2" />
            {t("noExercises")}
          </CardContent>
        </Card>
      )}
      <div className="space-y-3">
        {fields.map((row, index) => {
          const mode = watch(`exercises.${index}.mode`);
          return (
            <Card key={row.id}>
              <CardHeader className="flex-row items-center justify-between space-y-0">
                <CardTitle className="min-w-0 text-base break-words">
                  {index + 1}. {nameOf(row.exerciseId)}
                </CardTitle>
                <div className="flex items-center gap-1">
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    onClick={() => move(index, index - 1)}
                    disabled={index === 0}
                    aria-label={t("moveUp")}
                  >
                    <ArrowUp className="h-4 w-4" />
                  </Button>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    onClick={() => move(index, index + 1)}
                    disabled={index === fields.length - 1}
                    aria-label={t("moveDown")}
                  >
                    <ArrowDown className="h-4 w-4" />
                  </Button>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    onClick={() => remove(index)}
                    aria-label={t("remove")}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor={`exercise-${index}-mode`}>{t("mode")}</Label>
                  <Select
                    id={`exercise-${index}-mode`}
                    options={MODES.map((value) => ({ value, label: tMode(value) }))}
                    value={mode}
                    onValueChange={(next) => setMode(index, next)}
                  />
                </div>
                {numberField(index, "sets")}
                {mode === "Duration" ? (
                  numberField(index, "targetSeconds")
                ) : (
                  <>
                    {numberField(index, "repsMin")}
                    {numberField(index, "repsMax")}
                  </>
                )}
                {numberField(index, "restTimeSeconds")}
                {numberField(index, "rpeTarget")}
                <Badge variant="outline" className="self-end">
                  {t(mode === "Duration" ? "countsSeconds" : "countsVolume")}
                </Badge>
              </CardContent>
            </Card>
          );
        })}
      </div>
      {failure && (
        <p role="alert" className="text-sm text-destructive">
          {tFailure(failure)}
        </p>
      )}
      <Button type="submit" disabled={isSubmitting}>
        {isSubmitting ? t("saving") : submitLabel}
      </Button>
    </form>
  );
}

function NumberField({
  id,
  label,
  input,
  error,
}: {
  id: string;
  label: string;
  input: UseFormRegisterReturn;
  error?: string;
}) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        aria-invalid={!!error}
        aria-describedby={error && `${id}-error`}
        {...input}
      />
      {error && (
        <p id={`${id}-error`} className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
