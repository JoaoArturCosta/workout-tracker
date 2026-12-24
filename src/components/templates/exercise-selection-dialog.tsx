import { useState, useEffect, useMemo } from "react";
import { useTranslations } from "use-intl";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Plus,
  Search,
  Dumbbell,
  ArrowLeft,
  Edit2,
  Check,
  X,
} from "lucide-react";
import { useLocaleChoice } from "@/components/locale-provider";
import { message } from "@/components/message";
import { ReadStatus } from "@/components/read-status";
import { useReportFailure } from "@/hooks/use-report-failure";
import { api } from "@/lib/trpc";
import {
  CreateExerciseSchema,
  MuscleGroupEnum,
  type MuscleGroup,
} from "@/lib/schemas";
import { toast } from "@/components/ui/toast";
import type { ComponentProps } from "react";
import type { z } from "zod";

type CreateExerciseFormData = z.infer<typeof CreateExerciseSchema>;

/** What the dialog shows of an exercise. */
export interface ListedExercise {
  id: string;
  name: string;
  muscleGroup: MuscleGroup;
  equipment: string | null;
  isCustom: boolean | null;
  /** The person who looks made it, so they may change it. */
  own: boolean;
}

/** The exercises to choose from, as a read that may still run or have failed. */
export type ExerciseList = ComponentProps<typeof ReadStatus>["query"] & {
  data: ListedExercise[] | undefined;
};

/** `editing` is the search view with one exercise open for editing. */
type View = "closed" | "search" | "create" | { editing: string };

interface ExerciseSelectionDialogProps {
  trigger: React.ReactElement;
  /** Whoever opens the dialog decides what it offers. */
  exercises: ExerciseList;
  onExerciseSelect: (exercise: { id: string; name: string }) => void;
}

const NAME_MAX = 100;

// Simple string similarity function for duplicate detection
function similarity(a: string, b: string): number {
  const longer = a.length > b.length ? a : b;
  const shorter = a.length > b.length ? b : a;

  if (longer.length === 0) return 1.0;

  return (longer.length - levenshteinDistance(longer, shorter)) / longer.length;
}

function levenshteinDistance(a: string, b: string): number {
  const matrix = Array(b.length + 1)
    .fill(null)
    .map(() => Array(a.length + 1).fill(null));

  for (let i = 0; i <= a.length; i++) matrix[0][i] = i;
  for (let j = 0; j <= b.length; j++) matrix[j][0] = j;

  for (let j = 1; j <= b.length; j++) {
    for (let i = 1; i <= a.length; i++) {
      const indicator = a[i - 1] === b[j - 1] ? 0 : 1;
      matrix[j][i] = Math.min(
        matrix[j][i - 1] + 1,
        matrix[j - 1][i] + 1,
        matrix[j - 1][i - 1] + indicator
      );
    }
  }

  return matrix[b.length][a.length];
}

export function ExerciseSelectionDialog({
  trigger,
  exercises: exerciseList,
  onExerciseSelect,
}: ExerciseSelectionDialogProps) {
  const t = useTranslations("exercisePicker");
  const tMuscle = useTranslations("muscleGroup");
  const { locale } = useLocaleChoice();
  const report = useReportFailure();
  const muscleGroups = MuscleGroupEnum.options.map((value) => {
    const name = tMuscle(value);
    return { value, label: name[0].toLocaleUpperCase(locale) + name.slice(1) };
  });
  const [view, setView] = useState<View>("closed");
  const isCreating = view === "create";
  const [searchTerm, setSearchTerm] = useState("");
  const [muscleGroupFilter, setMuscleGroupFilter] = useState<string>("all");
  const [selectedMuscleGroup, setSelectedMuscleGroup] = useState<string>("");

  const editingExerciseId = typeof view === "object" ? view.editing : null;
  const [editForm, setEditForm] = useState<{
    name: string;
    muscleGroup: string;
    equipment: string;
  }>({
    name: "",
    muscleGroup: "",
    equipment: "",
  });

  const utils = api.useUtils();

  const exercises = exerciseList.data;

  // Create exercise form
  const {
    register,
    handleSubmit,
    formState: { errors },
    reset: resetForm,
    setValue,
  } = useForm<CreateExerciseFormData>({
    resolver: zodResolver(CreateExerciseSchema),
    defaultValues: {
      name: "",
      muscleGroup: undefined,
      equipment: "",
    },
  });

  /** The lists of exercises, and the templates, which show the name of each. */
  const refresh = () => {
    void utils.exercise.invalidate();
    void utils.template.getAll.invalidate();
    void utils.coach.programme.invalidate();
  };

  const createMutation = api.exercise.create.useMutation({
    onSuccess: (newExercise) => {
      // Select the newly created exercise first
      onExerciseSelect(newExercise);
      toast.success(message("exercisePicker.created"));
      close();
      refresh();
    },
    onError: (error) => report(error),
  });

  const updateMutation = api.exercise.update.useMutation({
    onSuccess: () => {
      // The dialog may have closed while this was saving.
      setView((now) => (typeof now === "object" ? "search" : now));
      toast.success(message("exercisePicker.updated"));
      refresh();
    },
    onError: (error) => report(error),
  });

  // Filter exercises based on search and muscle group
  const filteredExercises = useMemo(() => {
    if (!exercises) return [];

    return exercises.filter((exercise) => {
      const matchesSearch =
        !searchTerm ||
        exercise.name.toLowerCase().includes(searchTerm.toLowerCase());
      const matchesMuscleGroup =
        muscleGroupFilter === "all" ||
        exercise.muscleGroup === muscleGroupFilter;
      return matchesSearch && matchesMuscleGroup;
    });
  }, [exercises, searchTerm, muscleGroupFilter]);

  // Detect potential duplicates
  const potentialDuplicates = useMemo(() => {
    if (!searchTerm.trim() || !exercises) return [];

    return exercises
      .filter(
        (exercise) =>
          similarity(exercise.name.toLowerCase(), searchTerm.toLowerCase()) >
          0.7
      )
      .slice(0, 3); // Show max 3 similar exercises
  }, [exercises, searchTerm]);

  // Determine if we should show create option
  const shouldShowCreateOption = useMemo(() => {
    return (
      !!exercises &&
      searchTerm.trim().length > 2 &&
      (filteredExercises.length === 0 ||
        !filteredExercises.some(
          (ex) => ex.name.toLowerCase() === searchTerm.toLowerCase()
        ))
    );
  }, [exercises, searchTerm, filteredExercises]);

  // Auto-infer muscle group from exercise name
  useEffect(() => {
    if (searchTerm && !selectedMuscleGroup) {
      const term = searchTerm.toLowerCase();
      let inferredGroup = "";

      // Simple muscle group inference based on common exercise names
      if (
        term.includes("bench") ||
        term.includes("press") ||
        term.includes("fly") ||
        term.includes("push")
      ) {
        inferredGroup = "chest";
      } else if (
        term.includes("pull") ||
        term.includes("row") ||
        term.includes("deadlift")
      ) {
        inferredGroup = "back";
      } else if (
        term.includes("shoulder") ||
        term.includes("lateral") ||
        term.includes("overhead")
      ) {
        inferredGroup = "shoulders";
      } else if (
        term.includes("curl") ||
        term.includes("tricep") ||
        term.includes("bicep")
      ) {
        inferredGroup = "arms";
      } else if (
        term.includes("squat") ||
        term.includes("lunge") ||
        term.includes("leg")
      ) {
        inferredGroup = "legs";
      } else if (
        term.includes("plank") ||
        term.includes("crunch") ||
        term.includes("abs")
      ) {
        inferredGroup = "core";
      }

      if (inferredGroup && isCreating) {
        setSelectedMuscleGroup(inferredGroup);
        setValue("muscleGroup", inferredGroup as MuscleGroup);
      }
    }
  }, [searchTerm, selectedMuscleGroup, isCreating, setValue]);

  const getMuscleGroupColor = (muscleGroup: string) => {
    const colors: Record<string, string> = {
      chest: "bg-red-100 text-red-800",
      back: "bg-blue-100 text-blue-800",
      shoulders: "bg-yellow-100 text-yellow-800",
      arms: "bg-purple-100 text-purple-800",
      legs: "bg-green-100 text-green-800",
      core: "bg-orange-100 text-orange-800",
    };
    return colors[muscleGroup] || "bg-gray-100 text-gray-800";
  };

  const handleCreateExercise = () => {
    setView("create");
    setValue("name", searchTerm);
  };

  const handleBackToSearch = () => {
    setView("search");
    resetForm();
    setSelectedMuscleGroup("");
  };

  const onSubmit = (data: CreateExerciseFormData) => {
    createMutation.mutate({ ...data, equipment: data.equipment || null });
  };

  const handleMuscleGroupChange = (value: string) => {
    setSelectedMuscleGroup(value);
    setValue("muscleGroup", value as MuscleGroup, { shouldValidate: true });
  };

  const handleEditExercise = (exercise: ListedExercise) => {
    setView({ editing: exercise.id });
    setEditForm({
      name: exercise.name,
      muscleGroup: exercise.muscleGroup,
      equipment: exercise.equipment || "",
    });
  };

  const handleSaveEdit = () => {
    if (!editingExerciseId) return;

    updateMutation.mutate({
      id: editingExerciseId,
      data: {
        name: editForm.name,
        muscleGroup: editForm.muscleGroup as MuscleGroup,
        equipment: editForm.equipment.trim() || null,
      },
    });
  };

  const handleCancelEdit = () => {
    setView("search");
    setEditForm({ name: "", muscleGroup: "", equipment: "" });
  };

  const close = () => {
    setView("closed");
    setSearchTerm("");
    setMuscleGroupFilter("all");
    resetForm();
    setSelectedMuscleGroup("");
  };

  const select = (exercise: ListedExercise) => {
    onExerciseSelect(exercise);
    close();
  };

  return (
    <Dialog
      open={view !== "closed"}
      onOpenChange={(open) => (open ? setView("search") : close())}
    >
      <DialogTrigger render={trigger} />
      <DialogContent className="w-[95vw] max-w-2xl max-h-[85vh] overflow-hidden flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {isCreating && (
              <Button
                variant="ghost"
                size="sm"
                onClick={handleBackToSearch}
                aria-label={t("back")}
                className="p-1 h-auto"
              >
                <ArrowLeft className="h-4 w-4" />
              </Button>
            )}
            {t(isCreating ? "createTitle" : "title")}
          </DialogTitle>
        </DialogHeader>

        <div className="flex-1 overflow-hidden flex flex-col space-y-4">
          {!isCreating ? (
            <>
              {/* Search and Filter Controls */}
              <div className="flex flex-col sm:flex-row gap-2">
                <div className="relative flex-1">
                  <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                  <Input
                    placeholder={t("search")}
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    className="pl-10"
                    autoFocus
                  />
                </div>
                <Select
                  aria-label={t("muscleGroup")}
                  className="w-full sm:w-40"
                  options={[{ value: "all", label: t("allMuscles") }, ...muscleGroups]}
                  value={muscleGroupFilter}
                  onValueChange={setMuscleGroupFilter}
                />
              </div>

              {/* Results Area */}
              <div className="flex-1 overflow-y-auto space-y-3">
                {/* Show potential duplicates warning if any */}
                {potentialDuplicates.length > 0 && shouldShowCreateOption && (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg">
                    <p className="text-sm font-medium text-amber-800 mb-2">
                      {t("similar")}
                    </p>
                    <div className="space-y-1">
                      {potentialDuplicates.map((exercise) => (
                        <button
                          key={exercise.id}
                          type="button"
                          onClick={() => select(exercise)}
                          className="text-sm text-amber-700 hover:text-amber-900 block"
                        >
                          • {exercise.name}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Create Exercise Option */}
                {shouldShowCreateOption && (
                  <Card
                    className="cursor-pointer hover:bg-primary/5 border-primary/20 transition-colors"
                    onClick={handleCreateExercise}
                  >
                    <CardContent className="p-3">
                      <div className="flex items-center gap-3">
                        <div className="flex-shrink-0 w-8 h-8 bg-primary/10 rounded-full flex items-center justify-center">
                          <Plus className="h-4 w-4 text-primary" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <h4 className="font-medium text-primary">
                            {t("createNamed", { name: searchTerm })}
                          </h4>
                          <p className="text-sm text-muted-foreground">
                            {t("createHint")}
                          </p>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                )}

                {/* Existing Exercises */}
                <ReadStatus what="exercises" query={exerciseList} />
                {!exercises ? null : filteredExercises.length > 0 ? (
                  <div className="space-y-2">
                    {searchTerm && (
                      <p className="text-sm text-muted-foreground px-1">
                        {t("found", { count: filteredExercises.length })}
                      </p>
                    )}
                    {filteredExercises.map((exercise) => (
                      <Card
                        key={exercise.id}
                        className={
                          editingExerciseId === exercise.id
                            ? "border-primary"
                            : "cursor-pointer hover:bg-muted/50 transition-colors"
                        }
                      >
                        <CardContent className="p-3">
                          {editingExerciseId === exercise.id ? (
                            // Edit mode
                            <div className="space-y-3">
                              <div className="space-y-2">
                                <Label className="text-xs" htmlFor="edit-exercise-name">
                                  {t("name")}
                                </Label>
                                <Input
                                  id="edit-exercise-name"
                                  maxLength={NAME_MAX}
                                  value={editForm.name}
                                  onChange={(e) =>
                                    setEditForm((prev) => ({
                                      ...prev,
                                      name: e.target.value,
                                    }))
                                  }
                                  className="text-sm"
                                />
                              </div>
                              <div className="grid grid-cols-2 gap-2">
                                <div className="space-y-2">
                                  <Label className="text-xs" htmlFor="edit-muscle-group">
                                    {t("muscleGroup")}
                                  </Label>
                                  <Select
                                    id="edit-muscle-group"
                                    options={muscleGroups}
                                    value={editForm.muscleGroup as MuscleGroup}
                                    onValueChange={(muscleGroup) =>
                                      setEditForm((prev) => ({
                                        ...prev,
                                        muscleGroup,
                                      }))
                                    }
                                  />
                                </div>
                                <div className="space-y-2">
                                  <Label className="text-xs" htmlFor="edit-equipment">
                                    {t("equipment")}
                                  </Label>
                                  <Input
                                    id="edit-equipment"
                                    value={editForm.equipment}
                                    onChange={(e) =>
                                      setEditForm((prev) => ({
                                        ...prev,
                                        equipment: e.target.value,
                                      }))
                                    }
                                    placeholder={t("optional")}
                                    className="text-sm"
                                  />
                                </div>
                              </div>
                              <div className="flex justify-end gap-2">
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={handleCancelEdit}
                                  disabled={updateMutation.isPending}
                                >
                                  <X className="h-3 w-3 mr-1" />
                                  {t("cancel")}
                                </Button>
                                <Button
                                  size="sm"
                                  onClick={handleSaveEdit}
                                  disabled={
                                    updateMutation.isPending ||
                                    !editForm.name.trim()
                                  }
                                >
                                  <Check className="h-3 w-3 mr-1" />
                                  {t(updateMutation.isPending ? "saving" : "save")}
                                </Button>
                              </div>
                            </div>
                          ) : (
                            // View mode
                            <div
                              className="flex justify-between items-center"
                              onClick={() => select(exercise)}
                            >
                              <div className="flex-1 min-w-0">
                                <h4 className="font-medium truncate">
                                  {exercise.name}
                                </h4>
                                <div className="flex flex-wrap items-center gap-2 mt-1">
                                  <Badge
                                    variant="secondary"
                                    className={getMuscleGroupColor(
                                      exercise.muscleGroup
                                    )}
                                  >
                                    {tMuscle(exercise.muscleGroup)}
                                  </Badge>
                                  {exercise.equipment && (
                                    <Badge
                                      variant="outline"
                                      className="text-xs"
                                    >
                                      {exercise.equipment}
                                    </Badge>
                                  )}
                                  {exercise.isCustom && (
                                    <Badge
                                      variant="outline"
                                      className="text-xs bg-blue-50 text-blue-700"
                                    >
                                      {t("custom")}
                                    </Badge>
                                  )}
                                </div>
                              </div>
                              <div className="flex items-center gap-1">
                                {exercise.own && (
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleEditExercise(exercise);
                                    }}
                                    aria-label={t("edit", { name: exercise.name })}
                                    className="h-8 w-8 p-0 opacity-60 hover:opacity-100"
                                  >
                                    <Edit2 className="h-3 w-3" />
                                  </Button>
                                )}
                                <Plus className="h-4 w-4 flex-shrink-0 ml-1 text-muted-foreground" />
                              </div>
                            </div>
                          )}
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                ) : searchTerm && !shouldShowCreateOption ? (
                  <div className="text-center py-8 text-muted-foreground">
                    <Search className="h-8 w-8 mx-auto mb-2 opacity-50" />
                    <p>{t("noneFound", { name: searchTerm })}</p>
                  </div>
                ) : !searchTerm ? (
                  <div className="text-center py-8 text-muted-foreground">
                    <Dumbbell className="h-8 w-8 mx-auto mb-2 opacity-50" />
                    <p>{t("startTyping")}</p>
                  </div>
                ) : null}
              </div>
            </>
          ) : (
            /* Create Exercise Form */
            <form
              onSubmit={(event) => {
                // React also passes this event to the template form around
                // the dialog, which would save the template.
                event.stopPropagation();
                void handleSubmit(onSubmit)(event);
              }}
              className="space-y-4 flex-1 overflow-y-auto"
            >
              <div className="space-y-2">
                <Label htmlFor="name">{t("name")}</Label>
                <Input
                  id="name"
                  maxLength={NAME_MAX}
                  placeholder={t("nameExample")}
                  {...register("name")}
                  className={errors.name ? "border-destructive" : ""}
                />
                {errors.name && (
                  <p className="text-sm text-destructive">
                    {t("nameMissing")}
                  </p>
                )}
              </div>

              <div className="space-y-2">
                <Label htmlFor="muscleGroup">{t("muscleGroup")}</Label>
                <Select
                  id="muscleGroup"
                  placeholder={t("muscleGroupChoose")}
                  options={muscleGroups}
                  value={selectedMuscleGroup as MuscleGroup}
                  onValueChange={handleMuscleGroupChange}
                  aria-invalid={!!errors.muscleGroup}
                />
                {errors.muscleGroup && (
                  <p className="text-sm text-destructive">
                    {t("muscleGroupMissing")}
                  </p>
                )}
              </div>

              <div className="space-y-2">
                <Label htmlFor="equipment">{t("equipmentOptional")}</Label>
                <Input
                  id="equipment"
                  placeholder={t("equipmentExample")}
                  {...register("equipment")}
                />
              </div>

              <div className="flex justify-end gap-2 pt-4">
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleBackToSearch}
                  disabled={createMutation.isPending}
                >
                  {t("cancel")}
                </Button>
                <Button
                  type="submit"
                  disabled={createMutation.isPending}
                  className="min-w-[120px]"
                >
                  {t(createMutation.isPending ? "creating" : "createAndAdd")}
                </Button>
              </div>
            </form>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
