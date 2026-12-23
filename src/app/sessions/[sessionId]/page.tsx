"use client";

import { use, useMemo, useState } from "react";
import Link from "next/link";
import { signIn, useSession } from "next-auth/react";
import { api } from "@/lib/trpc";
import { findCurrentSet, findLatestCompletedSet, resolveSelection } from "@/lib/workouts/current-set";
import type { SetResult } from "@/lib/workouts/contracts";
import { deriveSessionView } from "@/lib/workouts/session-view";
import { isEnded } from "@/lib/workouts/state-machine";
import { useActiveWorkout } from "@/hooks/use-active-workout";
import { useDeviceControl } from "@/hooks/use-device-control";
import { useDeviceId } from "@/hooks/use-device-id";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { WorkoutHeader } from "@/components/sessions/workout-header";
import { WorkoutChecklist, type ChecklistExercise } from "@/components/sessions/workout-checklist";
import type { SetChecklistResult } from "@/components/sessions/set-checklist-row";
import { WorkoutActions } from "@/components/sessions/workout-actions";
import { RestTimer } from "@/components/sessions/rest-timer";
import { PreviousSessionValues } from "@/components/sessions/previous-session-values";
import { ControllerControls } from "@/components/sessions/controller-controls";
import { exportLocalCopy } from "@/components/sessions/export-local-copy";
import { SyncConflictDialog } from "@/components/sessions/sync-conflict-dialog";
import { useOnline } from "@/hooks/use-online";
import { ArrowLeft, Download, LogIn } from "lucide-react";
import { toast } from "sonner";

interface SessionPageProps { params: Promise<{ sessionId: string }> }

function normalizeSetResult(mode: ChecklistExercise["mode"], result: { externalLoadKg: number; actualReps?: number; actualSeconds?: number; rpe: number | null }): SetResult {
  return mode === "Duration"
    ? { mode: "Duration", externalLoadKg: result.externalLoadKg, actualSeconds: result.actualSeconds ?? 1, actualReps: null, rpe: result.rpe }
    : { mode: "Reps", externalLoadKg: result.externalLoadKg, actualReps: result.actualReps ?? 1, actualSeconds: null, rpe: result.rpe };
}

export default function SessionPage({ params }: SessionPageProps) {
  const { sessionId } = use(params);
  const { status: auth } = useSession();
  const isAuthenticated = auth === "authenticated";
  const deviceId = useDeviceId();
  const { server, serverError, local, sync, change, refresh, takeServerVersion } = useActiveWorkout({ sessionId, deviceId, authenticated: isAuthenticated });
  const view = deriveSessionView({ server, serverError, local, sync, deviceId, auth });
  const control = useDeviceControl({ sessionId, deviceId, register: isAuthenticated && server?.status === "Active", refresh });
  const [controllerOpen, setControllerOpen] = useState(false);
  const online = useOnline();
  // Refetched while open, so a device appears as soon as it opens the workout.
  // Asked even if the session looks lost: one failed check reads the same.
  const devices = api.device.list.useQuery(undefined, { enabled: controllerOpen, staleTime: 0, gcTime: 0, retry: false, refetchInterval: 3_000 });
  const [selectedSetId, setSelectedSetId] = useState<string | null>(null);

  const workout = "workout" in view ? view.workout : undefined;
  const readOnly = view.type !== "controlling" || control.state !== "idle";
  const exercises = useMemo<ChecklistExercise[]>(() => workout?.occurrences.map((occurrence) => ({ id: occurrence.id, exerciseName: occurrence.exerciseName, mode: occurrence.mode, repsMin: occurrence.repsMin, repsMax: occurrence.repsMax, targetSeconds: occurrence.targetSeconds, sets: occurrence.sets.map((set) => ({ id: set.id, setNumber: set.setNumber, status: set.status, completedAt: set.completedAt, actualReps: set.actualReps, actualSeconds: set.actualSeconds, externalLoadKg: set.externalLoadKg, rpe: set.rpe })) })) ?? [], [workout]);
  const flatSets = useMemo(() => workout?.occurrences.flatMap((occurrence) => occurrence.sets.map((set) => ({ id: set.id, exerciseOccurrenceId: occurrence.id, status: set.status, completedAt: set.completedAt, set, occurrence }))) ?? [], [workout]);
  const currentId = findCurrentSet(flatSets)?.id;
  const latestCompletedSetId = findLatestCompletedSet(flatSets)?.id;
  const pendingCount = flatSets.filter(({ status }) => status === "Pending").length;
  const completedSets = flatSets.filter(({ status }) => status === "Completed").length;
  const selected = resolveSelection(flatSets, selectedSetId);
  const selectedOccurrence = selected?.occurrence;
  const priorQueryInput = useMemo(() => ({
    templateId: workout?.templateId ?? "00000000-0000-0000-0000-000000000000",
    exerciseId: selectedOccurrence?.exerciseId ?? "00000000-0000-0000-0000-000000000000",
    mode: selectedOccurrence?.mode === "Duration" ? "Duration" as const : "Reps" as const,
    setNumber: selected?.set.setNumber ?? 1,
  }), [selected?.set.setNumber, selectedOccurrence?.exerciseId, selectedOccurrence?.mode, workout?.templateId]);
  const priorQueryEnabled = isAuthenticated && !!workout?.templateId && !!selected && selected.status !== "Completed";
  const priorQuery = api.session.getPriorSetValues.useQuery(priorQueryInput, { enabled: priorQueryEnabled });

  const exportArchive = local?.archived && <Button variant="outline" size="sm" onClick={() => void exportLocalCopy(sessionId).catch((error: Error) => toast.error(error.message))}><Download />Export recovery copy</Button>;

  if (view.type === "loading") return <div className="container mx-auto p-6">Loading workout…</div>;
  if (view.type === "signed-out") return <div className="container mx-auto flex min-h-[400px] items-center justify-center p-6"><Card className="max-w-md"><CardContent className="space-y-4 pt-6 text-center"><LogIn className="mx-auto" /><h2 className="text-xl font-semibold">Sign in required</h2><p className="text-sm text-muted-foreground">Sign in to view this workout.</p><Button onClick={() => signIn()}>Sign in</Button></CardContent></Card></div>;
  if (view.type === "unavailable") return <div className="container mx-auto space-y-3 p-6"><p role="alert">Unable to load this workout: {view.message}</p><div className="flex flex-wrap gap-2"><Button variant="outline" size="sm" asChild><Link href="/sessions">Back to workouts</Link></Button>{exportArchive}</div></div>;

  const completeSet = async (setId: string, result: SetChecklistResult) => {
    const source = flatSets.find(({ id }) => id === setId);
    if (!source || readOnly) return false;
    const command = { sessionSetId: setId, result: normalizeSetResult(source.set.mode, result) };
    const endsWorkout = flatSets.every(({ id, status }) => id === setId || status === "Completed");
    if (source.status !== "Pending" && endsWorkout && !window.confirm("Complete this workout?")) return false;
    if (source.status !== "Pending" || pendingCount > 1) return change({ type: "SaveSet", ...command });
    return window.confirm("Complete this workout?") && change({ type: "Finish", ...command });
  };
  const saveSet = async (setId: string, result: SetChecklistResult) => {
    const source = flatSets.find(({ id }) => id === setId);
    if (!source || readOnly) return false;
    return change({ type: "EditCompletedSet", sessionSetId: setId, result: normalizeSetResult(source.set.mode, result) });
  };
  const skipSet = (setId: string) => {
    // Follow the Current set to wherever it moves.
    setSelectedSetId(null);
    void change({ type: "SkipSet", sessionSetId: setId });
  };
  const useServer = async () => {
    if (await takeServerVersion()) return;
    toast.info("The server no longer has this workout. A copy stays on this device.");
  };

  const ended = view.type === "ended";
  const status = view.type === "blocked" ? "Sync-conflicted" : view.type === "ending" ? "Sync-pending" : view.workout.status;
  const failing = sync.type === "queued" && sync.reason === "failing";
  const canMoveControl = !!deviceId && !ended && view.type !== "ending" && !(server && isEnded(server.status));
  return <main className="container mx-auto max-w-3xl space-y-5 p-4 sm:p-6">
    {ended && <Button variant="ghost" size="sm" asChild className="-ml-3 w-fit"><Link href="/progress"><ArrowLeft />Back to history</Link></Button>}
    <WorkoutHeader name={view.workout.templateName} status={status} completedSets={completedSets} totalSets={flatSets.length} startedAt={String(view.workout.startTime)} />
    {(view.type === "blocked" || failing) && <SyncConflictDialog sessionId={sessionId} block={sync.type === "blocked" ? sync.block : null} onUseServerVersion={useServer} />}
    {sync.type === "queued" && (sync.reason === "offline" || sync.reason === "retrying") && <p role="status" className="text-sm text-muted-foreground">{sync.reason === "offline" ? "You are offline." : "The connection is unstable."} {sync.count} {sync.count === 1 ? "change" : "changes"} will sync later.</p>}
    {view.type !== "blocked" && exportArchive}
    {sync.type === "storage-error" && <p role="alert" className="text-sm text-destructive">Changes can&apos;t be saved on this device: {sync.message}</p>}
    {sync.type === "queued" && sync.reason === "signed-out" && <Card><CardContent className="flex flex-wrap items-center justify-between gap-3 p-4"><p className="text-sm">Sign in with the account that started this workout to sync {sync.count} {sync.count === 1 ? "change" : "changes"}.</p><Button size="sm" onClick={() => signIn()}><LogIn />Sign in</Button></CardContent></Card>}
    {!ended && <WorkoutActions onDeviceControl={canMoveControl ? () => setControllerOpen(true) : undefined} canUndo={!readOnly && completedSets > 0} onUndo={readOnly ? undefined : () => { if (latestCompletedSetId) void change({ type: "Undo", sessionSetId: latestCompletedSetId }); }} onEnd={readOnly ? undefined : () => void change({ type: "End" })} onDiscard={readOnly ? undefined : () => void change({ type: "Discard" })} />}
    {canMoveControl && <ControllerControls deviceId={deviceId} devices={devices.data} devicesError={!online ? "You are offline. Connect to hand off." : devices.error?.data?.httpStatus === 401 ? "Sign in to hand off." : devices.error ? "Your devices can't be loaded. Trying again…" : null} open={controllerOpen} onOpenChange={setControllerOpen} hideTrigger controllerState={view.controllerDeviceId === deviceId ? "Controlling" : "ReadOnly"} controllerDeviceId={view.controllerDeviceId} controllerEpoch={view.controllerEpoch} acknowledgedRevision={view.revision} pendingOperationCount={local?.queue.length ?? 0} disabled={control.state !== "idle"} onHandoff={(nextDeviceId) => void control.handOff(nextDeviceId)} onReplaceLostDevice={() => { if (window.confirm("Replace the lost controller? Unsynced changes may be lost.")) void control.takeOver(); }} />}
    {view.workout.rest && !readOnly && <RestTimer startedAt={view.workout.rest.startedAt} dueAt={view.workout.rest.dueAt} onSkip={() => void change({ type: "SkipRest" })} />}
    <Card><CardHeader><CardTitle>Exercises</CardTitle></CardHeader><CardContent><WorkoutChecklist exercises={exercises} prior={priorQueryEnabled ? priorQuery.data : undefined} selectedSetId={selectedSetId} onSelectSet={setSelectedSetId} readOnly={readOnly} onCompleteSet={completeSet} onUncompleteSet={(setId) => void change({ type: "Undo", sessionSetId: setId })} onSkipSet={!readOnly && currentId && pendingCount > 1 ? skipSet : undefined} onSaveSet={saveSet} /></CardContent></Card>
    {!ended && selectedOccurrence && selected && <PreviousSessionValues templateId={view.workout.templateId} exerciseId={selectedOccurrence.exerciseId} mode={selectedOccurrence.mode} setNumber={selected.set.setNumber} prior={priorQuery.data ?? null} />}
  </main>;
}
