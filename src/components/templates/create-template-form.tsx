import { useTranslations } from "use-intl";

import { message } from "@/components/message";
import { TemplateForm } from "@/components/templates/template-form";
import { useExerciseList } from "@/components/templates/use-exercise-list";
import { toast } from "@/components/ui/toast";
import { api } from "@/lib/trpc";

export function CreateTemplateForm({
  onSuccess,
  selectedDay = 1,
}: {
  onSuccess: () => void;
  selectedDay?: number;
}) {
  const t = useTranslations("templateEditor");
  const create = api.template.create.useMutation({
    onSuccess: () => {
      toast.success(message("templateEditor.created"));
      onSuccess();
    },
    // The form says why, instead of a toast.
    onError: () => {},
  });
  return (
    <TemplateForm
      initial={{ name: "", dayNumber: selectedDay, exercises: [] }}
      exercises={useExerciseList()}
      submitLabel={t("create")}
      onSave={(values) => create.mutateAsync(values)}
    />
  );
}
