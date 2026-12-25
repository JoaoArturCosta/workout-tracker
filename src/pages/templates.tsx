import { useState } from "react";
import { useTranslations } from "use-intl";
import { useSession } from "@/lib/session-client";
import { api } from "@/lib/trpc";
import { ReadStatus } from "@/components/read-status";
import { SignInRequired } from "@/components/sign-in-required";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CreateTemplateForm } from "@/components/templates/create-template-form";
import { EditTemplateForm } from "@/components/templates/edit-template-form";
import { Clock, Copy, Edit, Play, Plus, Archive, RotateCcw, Dumbbell } from "lucide-react";
import { message } from "@/components/message";
import { toast } from "@/components/ui/toast";
import { useReportFailure } from "@/hooks/use-report-failure";
import { useStartWorkout } from "@/hooks/use-start-workout";
import { TEMPLATE_NAME_MAX } from "@/lib/schemas";

// Legacy and expanded template rows coexist until the contract migration.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyRecord = Record<string, any>;

type TemplateDialog =
  | { type: "closed" | "create" }
  | { type: "edit"; templateId: string };

export default function TemplatesPage() {
  const t = useTranslations("templateList");
  const copyName = (name: string) => {
    const room = TEMPLATE_NAME_MAX - t("copyOf", { name: "" }).length;
    return t("copyOf", { name: name.slice(0, room).trimEnd() });
  };
  const { data: session, status } = useSession();
  const [selectedDay, setSelectedDay] = useState(1);
  const [dialog, setDialog] = useState<TemplateDialog>({ type: "closed" });
  const closeDialog = () => setDialog({ type: "closed" });
  const templateApi = api.template;
  const utils = api.useUtils();
  const query = templateApi.getAll.useQuery({ includeArchived: true }, { enabled: !!session?.user });
  // Home and Workouts list templates too, so refresh every cached list.
  const refreshTemplates = () => void utils.template.getAll.invalidate();
  const templates = ((query.data ?? []) as AnyRecord[]);
  const report = useReportFailure();
  const { startWorkout, canStart } = useStartWorkout();
  const onError = (error: unknown) => report(error, { overrides: { NOT_FOUND: "templateUnavailable" } });
  const duplicate = templateApi.duplicate.useMutation({ onSuccess: () => { toast.success(message("templateList.duplicated")); refreshTemplates(); }, onError });
  const archive = templateApi.archive.useMutation({ onSuccess: () => { toast.success(message("templateList.archived")); refreshTemplates(); }, onError });
  const restore = templateApi.restore.useMutation({ onSuccess: () => { toast.success(message("templateList.restored")); refreshTemplates(); }, onError });

  if (status === "loading") return <div className="container mx-auto p-6">{t("loading")}</div>;
  if (status === "unauthenticated") return <SignInRequired>{t("signIn")}</SignInRequired>;

  const isArchived = (item: AnyRecord) => !!item.archivedAt || !!item.archived_at;
  const byDay = (day: number) => templates.filter((item) => Number(item.dayNumber ?? item.day_number) === day).sort((left, right) => Number(isArchived(left)) - Number(isArchived(right)));
  const act = (item: AnyRecord) => { const id = item.id; if (isArchived(item)) restore?.mutate({ id }); else archive?.mutate({ id }); };

  return <main className="container mx-auto space-y-6 p-4 sm:p-6">
    <header className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center"><div><h1 className="text-3xl font-bold">{t("title")}</h1><p className="text-muted-foreground">{t("intro")}</p></div><Dialog open={dialog.type === "create"} onOpenChange={(open) => setDialog({ type: open ? "create" : "closed" })}><DialogTrigger className={buttonVariants()}><Plus className="h-4 w-4" />{t("create")}</DialogTrigger><DialogContent className="max-h-[90vh] overflow-y-auto max-sm:p-4"><DialogHeader><DialogTitle>{t("create")}</DialogTitle></DialogHeader><CreateTemplateForm selectedDay={selectedDay} onSuccess={() => { closeDialog(); refreshTemplates(); }} /></DialogContent></Dialog></header>
    <Tabs value={String(selectedDay)} onValueChange={(value) => setSelectedDay(Number(value))}><TabsList className="grid w-full grid-cols-7">{Array.from({ length: 7 }, (_, i) => <TabsTrigger key={i + 1} value={String(i + 1)}>{t("day", { day: i + 1 })}</TabsTrigger>)}</TabsList>{Array.from({ length: 7 }, (_, i) => i + 1).map((day) => <TabsContent key={day} value={String(day)} className="mt-5"><div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">{byDay(day).map((template) => { const rows = template.template_exercises ?? template.templateExercises ?? []; const archived = isArchived(template); const coached = !!template.coached; return <Card key={template.id} className={archived ? "opacity-70" : ""}><CardHeader><div className="flex items-start justify-between gap-2"><div><CardTitle>{template.name}</CardTitle><div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground"><Badge variant="outline">{t("day", { day })}</Badge><span>{t("exercises", { count: rows.length })}</span>{coached && <Badge>{t("fromCoach")}</Badge>}{archived && <Badge variant="secondary">{t("isArchived")}</Badge>}</div></div><div className="flex gap-1">{coached && !archived && <Button variant="ghost" size="icon" onClick={() => void startWorkout(template.id)} disabled={!canStart} aria-label={t("start", { name: template.name })}><Play className="h-4 w-4" /></Button>}{!coached && !archived && <Button variant="ghost" size="icon" onClick={() => setDialog({ type: "edit", templateId: template.id })} aria-label={t("edit")}><Edit className="h-4 w-4" /></Button>}{!archived && <Button variant="ghost" size="icon" onClick={() => duplicate.mutate({ id: template.id, newDayNumber: day === 7 ? 1 : day + 1, newName: copyName(template.name) })} aria-label={t("duplicate")}><Copy className="h-4 w-4" /></Button>}{!coached && <Button variant="ghost" size="icon" onClick={() => act(template)} aria-label={t(archived ? "restore" : "archive")}>{archived ? <RotateCcw className="h-4 w-4" /> : <Archive className="h-4 w-4" />}</Button>}</div></div></CardHeader><CardContent className="space-y-3"><div className="flex items-center justify-between text-sm text-muted-foreground"><span className="inline-flex items-center gap-1"><Dumbbell className="h-3 w-3" />{t("sets", { count: rows.reduce((sum: number, row: AnyRecord) => sum + Number(row.sets ?? 0), 0) })}</span><span className="inline-flex items-center gap-1"><Clock className="h-3 w-3" />{t("rest", { seconds: rows.reduce((sum: number, row: AnyRecord) => sum + Number(row.sets ?? 0) * Number(row.restTimeSeconds ?? row.rest_time_seconds ?? 120), 0) })}</span></div>{rows.slice(0, 4).map((row: AnyRecord, index: number) => <div key={row.id ?? index} className="flex items-center justify-between text-xs"><span>{row.exercise?.name ?? row.exercises?.name ?? t("unnamedExercise")}</span><Badge variant="outline">{row.mode === "Duration" ? t("durationTarget", { seconds: row.targetSeconds ?? row.target_seconds ?? "—" }) : t("repsTarget", { min: row.repsMin ?? row.reps_min ?? "—", max: row.repsMax ?? row.reps_max ?? "—" })}</Badge></div>)}</CardContent></Card>; })}</div><ReadStatus what="templates" query={query} />{query.data && byDay(day).length === 0 && <Card className="border-dashed"><CardContent className="p-8 text-center text-sm text-muted-foreground">{t("noneForDay", { day })}</CardContent></Card>}</TabsContent>)}</Tabs>
    {dialog.type === "edit" && <Dialog open onOpenChange={closeDialog}><DialogContent className="max-h-[90vh] overflow-y-auto max-sm:p-4"><DialogHeader><DialogTitle>{t("editTitle")}</DialogTitle></DialogHeader><EditTemplateForm templateId={dialog.templateId} onSuccess={() => { closeDialog(); refreshTemplates(); }} /></DialogContent></Dialog>}
  </main>;
}
