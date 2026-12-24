import { useState } from "react";
import { Archive, Edit, Plus, RotateCcw } from "lucide-react";
import { useTranslations } from "use-intl";

import { TabRefused } from "@/components/coaching/client-refused";
import { lostAccess } from "@/components/coaching/lost-access";
import { message } from "@/components/message";
import { ReadStatus } from "@/components/read-status";
import {
  exercisesOf,
  TemplateForm,
  type TemplateFormValues,
  useOpened,
  valuesOf,
} from "@/components/templates/template-form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import { useReportFailure } from "@/hooks/use-report-failure";
import { api, type RouterOutputs } from "@/lib/trpc";

type Template = RouterOutputs["coach"]["programme"]["list"][number];
type Row = Template["template_exercises"][number];
type Editing = { templateId: string } | { newOnDay: number };

const DAYS = [1, 2, 3, 4, 5, 6, 7];

/** The templates of a client by day. The coach changes only those they wrote. */
export function ProgrammeTab({ clientId }: { clientId: string }) {
  const t = useTranslations("programme");
  const report = useReportFailure();
  const { coach } = api.useUtils();
  const [editing, setEditing] = useState<Editing | null>(null);
  // The client changes templates too, so ask again on each visit.
  const query = api.coach.programme.list.useQuery({ clientId }, { staleTime: 0 });
  const refresh = () => void coach.programme.list.invalidate({ clientId });
  const onError = (error: unknown) => {
    report(error);
    refresh();
  };
  const archive = api.coach.programme.archive.useMutation({
    onSuccess: () => {
      toast.success(message("templateList.archived"));
      refresh();
    },
    onError,
  });
  const restore = api.coach.programme.restore.useMutation({
    onSuccess: () => {
      toast.success(message("templateList.restored"));
      refresh();
    },
    onError,
  });

  if (lostAccess(query)) return <TabRefused clientId={clientId} error={query.error} />;
  if (!query.data) return <ReadStatus what="programme" query={query} />;

  const templates = query.data;
  const onDay = (day: number) =>
    templates
      .filter(({ dayNumber }) => dayNumber === day)
      .sort((a, b) => Number(!!a.archivedAt) - Number(!!b.archivedAt));
  const freeDay = DAYS.find((day) => onDay(day).every(({ archivedAt }) => archivedAt)) ?? 1;

  return (
    <div className="space-y-6 pt-2">
      <div className="flex flex-col items-start justify-between gap-3 sm:flex-row">
        <p className="text-sm text-muted-foreground">
          {t(templates.length ? "intro" : "empty")}
        </p>
        <Button onClick={() => setEditing({ newOnDay: freeDay })}>
          <Plus className="h-4 w-4" />
          {t("create")}
        </Button>
      </div>
      {DAYS.filter((day) => onDay(day).length > 0).map((day) => (
        <section key={day} className="space-y-3">
          <h2 className="text-lg font-semibold">{t("day", { day })}</h2>
          <div className="grid gap-4 md:grid-cols-2">
            {onDay(day).map((template) => (
              <TemplateCard
                key={template.id}
                template={template}
                busy={archive.isPending || restore.isPending}
                onEdit={() => setEditing({ templateId: template.id })}
                onMove={() =>
                  (template.archivedAt ? restore : archive).mutate({
                    clientId,
                    templateId: template.id,
                    updatedAt: template.updatedAt,
                  })
                }
              />
            ))}
          </div>
        </section>
      ))}
      {editing && (
        <TemplateDialog
          clientId={clientId}
          editing={editing}
          onClose={() => {
            setEditing(null);
            // Only now: a refused list would take the typed values with it.
            refresh();
          }}
        />
      )}
    </div>
  );
}

function TemplateCard({
  template,
  busy,
  onEdit,
  onMove,
}: {
  template: Template;
  busy: boolean;
  onEdit: () => void;
  onMove: () => void;
}) {
  const t = useTranslations("programme");
  const { name, editable, archivedAt } = template;
  const asked = ({ sets, mode, targetSeconds, repsMin, repsMax }: Row) => {
    const each =
      mode === "Duration"
        ? t("seconds", { seconds: targetSeconds ?? "—" })
        : [...new Set([repsMin, repsMax])].map((reps) => reps ?? "—").join("-");
    return `${sets ?? "—"} × ${each}`;
  };
  return (
    <Card className="gap-4 p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 space-y-2">
          <h3 className="font-semibold break-words">{name}</h3>
          <div className="flex flex-wrap gap-2">
            <Badge variant={editable ? "default" : "outline"}>
              {t(editable ? "fromYou" : "clientsOwn")}
            </Badge>
            {archivedAt && <Badge variant="secondary">{t("isArchived")}</Badge>}
          </div>
        </div>
        {editable && (
          <div className="flex shrink-0">
            {!archivedAt && (
              <Button variant="ghost" size="icon" onClick={onEdit} aria-label={t("edit", { name })}>
                <Edit className="h-4 w-4" />
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon"
              disabled={busy}
              onClick={onMove}
              aria-label={t(archivedAt ? "restore" : "archive", { name })}
            >
              {archivedAt ? <RotateCcw className="h-4 w-4" /> : <Archive className="h-4 w-4" />}
            </Button>
          </div>
        )}
      </div>
      <ul className="space-y-2 text-sm">
        {template.template_exercises.map((row) => (
          <li key={row.id}>
            <div className="flex justify-between gap-3">
              <span className="min-w-0 break-words">
                {row.exercise?.name ?? t("unnamedExercise")}
              </span>
              <span className="shrink-0 tabular-nums">
                {asked(row)}
              </span>
            </div>
            <p className="text-xs text-muted-foreground">
              {row.rpeTarget === null
                ? t("rest", { seconds: row.restTimeSeconds ?? "—" })
                : t("restAndRpe", { seconds: row.restTimeSeconds ?? "—", rpe: row.rpeTarget })}
            </p>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function TemplateDialog({
  clientId,
  editing,
  onClose,
}: {
  clientId: string;
  editing: Editing;
  onClose: () => void;
}) {
  const t = useTranslations("programme");
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-h-[90vh] overflow-y-auto max-sm:p-4">
        <DialogHeader>
          <DialogTitle>{t("templateId" in editing ? "editTitle" : "create")}</DialogTitle>
        </DialogHeader>
        {"templateId" in editing ? (
          <EditForm clientId={clientId} templateId={editing.templateId} onSaved={onClose} />
        ) : (
          <CreateForm clientId={clientId} day={editing.newOnDay} onSaved={onClose} />
        )}
      </DialogContent>
    </Dialog>
  );
}

// The form says why a save was refused, instead of a toast.
const onError = () => {};

function CreateForm({
  clientId,
  day,
  onSaved,
}: {
  clientId: string;
  day: number;
  onSaved: () => void;
}) {
  const t = useTranslations("templateEditor");
  const exercises = api.coach.programme.exercises.useQuery({ clientId });
  const create = api.coach.programme.create.useMutation({
    onSuccess: () => {
      toast.success(message("templateEditor.created"));
      onSaved();
    },
    onError,
  });
  return (
    <TemplateForm
      initial={{ name: "", dayNumber: day, exercises: [] }}
      exercises={exercises}
      submitLabel={t("create")}
      onSave={(data: TemplateFormValues) => create.mutateAsync({ clientId, data })}
    />
  );
}

function EditForm({
  clientId,
  templateId,
  onSaved,
}: {
  clientId: string;
  templateId: string;
  onSaved: () => void;
}) {
  const t = useTranslations("templateEditor");
  // Not cached after closing, so opening again never starts from old values.
  const query = api.coach.programme.get.useQuery({ clientId, templateId }, { gcTime: 0 });
  const opened = useOpened(query.data);
  const exercises = api.coach.programme.exercises.useQuery({ clientId });
  const update = api.coach.programme.update.useMutation({
    onSuccess: () => {
      toast.success(message("templateEditor.updated"));
      onSaved();
    },
    onError,
  });
  if (!opened) return <ReadStatus what="template" query={query} />;
  return (
    <TemplateForm
      initial={valuesOf(opened)}
      exercises={exercises}
      named={exercisesOf(opened)}
      submitLabel={t("save")}
      onSave={(data) =>
        update.mutateAsync({ clientId, templateId, updatedAt: opened.updatedAt, data })
      }
    />
  );
}
