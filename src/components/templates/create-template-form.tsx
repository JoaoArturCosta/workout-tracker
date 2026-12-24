import { TemplateForm } from "@/components/templates/template-form";
import { toast } from "@/components/ui/toast";
import { api } from "@/lib/trpc";

export function CreateTemplateForm({
  onSuccess,
  selectedDay = 1,
}: {
  onSuccess: () => void;
  selectedDay?: number;
}) {
  const create = api.template.create.useMutation({
    onSuccess: () => {
      toast.success("Template created");
      onSuccess();
    },
    onError: (error) => toast.error(error.message),
  });
  return (
    <TemplateForm
      initial={{ name: "", dayNumber: selectedDay, exercises: [] }}
      submitLabel="Create template"
      saving={create.isPending}
      onSubmit={(values) => create.mutate(values)}
    />
  );
}
