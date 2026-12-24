import { useTranslations } from "use-intl";

import { message } from "@/components/message";
import { ReadStatus } from "@/components/read-status";
import {
  exercisesOf,
  TemplateForm,
  useOpened,
  valuesOf,
} from "@/components/templates/template-form";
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
  const opened = useOpened(query.data);
  const exercises = useExerciseList();
  const utils = api.useUtils();
  const update = api.template.update.useMutation({
    onSuccess: () => {
      toast.success(message("templateEditor.updated"));
      onSuccess();
    },
    // The list behind this form may show a template that has changed, or changed hands.
    onError: () => void utils.template.getAll.invalidate(),
  });

  if (!opened) return <ReadStatus what="template" query={query} />;
  return (
    <TemplateForm
      initial={valuesOf(opened)}
      exercises={exercises}
      named={exercisesOf(opened)}
      submitLabel={t("save")}
      onSave={(data) =>
        update.mutateAsync({ id: templateId, updatedAt: opened.updatedAt, data })
      }
    />
  );
}
