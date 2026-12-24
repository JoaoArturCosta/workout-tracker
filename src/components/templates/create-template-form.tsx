import { TemplateForm } from "@/components/templates/template-form";
import { toast } from "@/components/ui/toast";
import { useReportFailure } from "@/hooks/use-report-failure";
import { failureKey } from "@/lib/i18n/failure-key";
import { api } from "@/lib/trpc";

export function CreateTemplateForm({
  onSuccess,
  selectedDay = 1,
}: {
  onSuccess: () => void;
  selectedDay?: number;
}) {
  const report = useReportFailure();
  const create = api.template.create.useMutation({
    onSuccess: () => {
      toast.success("Template created");
      onSuccess();
    },
    onError: (error) => report(failureKey(error)),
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
