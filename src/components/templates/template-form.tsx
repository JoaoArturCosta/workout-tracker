import {
  type Control,
  type FieldPath,
  useFieldArray,
  useForm,
  useFormState,
  type UseFormRegister,
} from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowDown, ArrowUp, Dumbbell, Plus, Trash2 } from "lucide-react";
import { z } from "zod";

import { ExerciseSelectionDialog } from "@/components/templates/exercise-selection-dialog";
import { DAYS, MODES } from "@/components/templates/template-options";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import {
  CreateTemplateExerciseSchema,
  CreateWorkoutTemplateSchema,
} from "@/lib/schemas";
import { api } from "@/lib/trpc";

// The server's own rules, so nothing passes here that it then refuses.
const TemplateFormSchema = CreateWorkoutTemplateSchema.pick({
  name: true,
  dayNumber: true,
}).extend({ exercises: z.array(CreateTemplateExerciseSchema) });

type FormInput = z.input<typeof TemplateFormSchema>;
export type TemplateFormValues = z.output<typeof TemplateFormSchema>;

interface TemplateFormProps {
  /** Read once. A later change does not replace what is being typed. */
  initial: TemplateFormValues;
  submitLabel: string;
  saving: boolean;
  onSubmit: (values: TemplateFormValues) => void;
}

export function TemplateForm({
  initial,
  submitLabel,
  saving,
  onSubmit,
}: TemplateFormProps) {
  const {
    register,
    control,
    handleSubmit,
    watch,
    setValue,
    formState: { errors },
  } = useForm<FormInput, unknown, TemplateFormValues>({
    resolver: zodResolver(TemplateFormSchema),
    defaultValues: initial,
  });
  const { fields, append, remove, move } = useFieldArray({
    control,
    name: "exercises",
  });
  const { data: allExercises = [] } = api.exercise.getAll.useQuery({});

  const addExercise = (exercise: { id: string }) =>
    append({
      exerciseId: exercise.id,
      orderIndex: fields.length,
      sets: 3,
      mode: "Reps",
      repsMin: 8,
      repsMax: 12,
      targetSeconds: null,
      rpeTarget: null,
      restTimeSeconds: 120,
    });

  const setMode = (index: number, mode: "Reps" | "Duration") => {
    setValue(`exercises.${index}.mode`, mode);
    if (mode === "Reps") {
      setValue(`exercises.${index}.targetSeconds`, null);
    } else {
      setValue(`exercises.${index}.repsMin`, null);
      setValue(`exercises.${index}.repsMax`, null);
    }
  };

  const save = handleSubmit((values) =>
    onSubmit({
      ...values,
      exercises: values.exercises.map((exercise, orderIndex) => ({
        ...exercise,
        orderIndex,
      })),
    })
  );

  return (
    <form className="space-y-6" noValidate onSubmit={save}>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor="template-name">Template name</Label>
          <Input
            id="template-name"
            aria-invalid={!!errors.name}
            aria-describedby={errors.name && "template-name-error"}
            {...register("name")}
          />
          {errors.name && (
            <p id="template-name-error" className="text-sm text-destructive">
              {errors.name.message}
            </p>
          )}
        </div>
        <div>
          <Label htmlFor="template-day">Day</Label>
          <Select
            id="template-day"
            options={DAYS}
            value={String(watch("dayNumber"))}
            onValueChange={(value) => setValue("dayNumber", Number(value))}
          />
        </div>
      </div>
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold">Exercise occurrences</h2>
        <ExerciseSelectionDialog
          trigger={
            <Button type="button" variant="outline">
              <Plus className="h-4 w-4" />
              Add exercise
            </Button>
          }
          onExerciseSelect={addExercise}
          title="Add exercise"
        />
      </div>
      {fields.length === 0 && (
        <Card className="border-dashed">
          <CardContent className="p-8 text-center text-sm text-muted-foreground">
            <Dumbbell className="mx-auto mb-2" />
            Add your first exercise occurrence.
          </CardContent>
        </Card>
      )}
      <div className="space-y-3">
        {fields.map((field, index) => {
          const name = allExercises.find(
            (exercise) => exercise.id === field.exerciseId
          )?.name;
          const mode = watch(`exercises.${index}.mode`) ?? "Reps";
          const number = { control, register };
          return (
            <Card key={field.id}>
              <CardHeader className="flex-row items-center justify-between space-y-0">
                <CardTitle className="text-base">
                  {index + 1}. {name ?? "Exercise"}
                </CardTitle>
                <div className="flex items-center gap-1">
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    onClick={() => move(index, index - 1)}
                    disabled={index === 0}
                    aria-label="Move exercise up"
                  >
                    <ArrowUp className="h-4 w-4" />
                  </Button>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    onClick={() => move(index, index + 1)}
                    disabled={index === fields.length - 1}
                    aria-label="Move exercise down"
                  >
                    <ArrowDown className="h-4 w-4" />
                  </Button>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    onClick={() => remove(index)}
                    aria-label="Remove exercise"
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <Label htmlFor={`exercise-${index}-mode`}>Mode</Label>
                  <Select
                    id={`exercise-${index}-mode`}
                    options={MODES}
                    value={mode}
                    onValueChange={(next) => setMode(index, next)}
                  />
                </div>
                <NumberField {...number} name={`exercises.${index}.sets`} label="Sets" min={1} max={20} />
                {mode === "Duration" ? (
                  <NumberField {...number} name={`exercises.${index}.targetSeconds`} label="Target seconds" min={1} max={3600} />
                ) : (
                  <>
                    <NumberField {...number} name={`exercises.${index}.repsMin`} label="Rep min" min={1} max={100} />
                    <NumberField {...number} name={`exercises.${index}.repsMax`} label="Rep max" min={1} max={100} />
                  </>
                )}
                <NumberField {...number} name={`exercises.${index}.restTimeSeconds`} label="Rest seconds" min={0} max={3600} />
                <NumberField {...number} name={`exercises.${index}.rpeTarget`} label="RPE target" min={6} max={10} />
                <Badge variant="outline" className="self-end">
                  {mode === "Duration" ? "Seconds count only" : "Volume and 1RM"}
                </Badge>
              </CardContent>
            </Card>
          );
        })}
      </div>
      <Button type="submit" disabled={saving}>
        {saving ? "Saving…" : submitLabel}
      </Button>
    </form>
  );
}

function NumberField({
  name,
  label,
  min,
  max,
  control,
  register,
}: {
  name: FieldPath<FormInput>;
  label: string;
  min: number;
  max: number;
  control: Control<FormInput, unknown, TemplateFormValues>;
  register: UseFormRegister<FormInput>;
}) {
  const id = name.replaceAll(".", "-");
  const error = control.getFieldState(name, useFormState({ control, name }))
    .error?.message;
  return (
    <div>
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type="number"
        min={min}
        max={max}
        aria-invalid={!!error}
        aria-describedby={error && `${id}-error`}
        {...register(name, {
          // An empty box is no value. As a number it would be NaN.
          setValueAs: (value: unknown) =>
            value === "" || value == null ? null : Number(value),
        })}
      />
      {error && (
        <p id={`${id}-error`} className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
