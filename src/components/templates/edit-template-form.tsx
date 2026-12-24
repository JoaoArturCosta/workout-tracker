import { ReadStatus } from "@/components/read-status";
import { TemplateForm } from "@/components/templates/template-form";
import { toast } from "@/components/ui/toast";
import { useReportFailure } from "@/hooks/use-report-failure";
import { failureKey } from "@/lib/i18n/failure-key";
import { api } from "@/lib/trpc";

export function EditTemplateForm({
  templateId,
  onSuccess,
}: {
  templateId: string;
  onSuccess: () => void;
}) {
  // Not cached after closing, so opening again never starts from old values.
  const query = api.template.getById.useQuery(
    { id: templateId },
    { gcTime: 0 }
  );
  const report = useReportFailure();
  const update = api.template.update.useMutation({
    onSuccess: () => {
      toast.success("Template updated");
      onSuccess();
    },
    onError: (error) => report(failureKey(error)),
  });

  if (!query.data) return <ReadStatus what="template" query={query} />;
  const { name, dayNumber, template_exercises: rows } = query.data;
  return (
    <TemplateForm
      initial={{
        name,
        dayNumber,
        exercises: rows.map((row) => ({
          exerciseId: row.exerciseId,
          orderIndex: row.orderIndex,
          sets: row.sets,
          mode: row.mode,
          repsMin: row.repsMin,
          repsMax: row.repsMax,
          targetSeconds: row.targetSeconds,
          rpeTarget: row.rpeTarget,
          restTimeSeconds: row.restTimeSeconds ?? 120,
        })),
      }}
      submitLabel="Save changes"
      saving={update.isPending}
      onSubmit={(data) => update.mutate({ id: templateId, data })}
    />
  );
}
