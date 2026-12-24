import { useTranslations } from "use-intl";

import { message } from "@/components/message";
import { ReadStatus } from "@/components/read-status";
import { exercisesOf, TemplateForm, valuesOf } from "@/components/templates/template-form";
import { useExerciseList } from "@/components/templates/use-exercise-list";
import { toast } from "@/components/ui/toast";
import { api } from "@/lib/trpc";

export function EditTemplateForm({
  templateId,
  onSuccess,
}: {
  templateId: string;
  onSuccess: () => void;
}) {
  const t = useTranslations("templateEditor");
  // Not cached after closing, so opening again never starts from old values.
  const query = api.template.getById.useQuery(
    { id: templateId },
    { gcTime: 0 }
  );
  const exercises = useExerciseList();
  const utils = api.useUtils();
  const update = api.template.update.useMutation({
    onSuccess: () => {
      toast.success(message("templateEditor.updated"));
      onSuccess();
    },
    // The list behind this form may show a template that has changed hands.
    onError: () => void utils.template.getAll.invalidate(),
  });

  if (!query.data) return <ReadStatus what="template" query={query} />;
  return (
    <TemplateForm
      initial={valuesOf(query.data)}
      exercises={exercises}
      named={exercisesOf(query.data)}
      submitLabel={t("save")}
      onSave={(data) => update.mutateAsync({ id: templateId, data })}
    />
  );
}
