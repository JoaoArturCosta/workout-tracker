import { useState } from "react";
import { useSession } from "@/lib/session-client";
import { useOnline } from "@/hooks/use-online";
import { BODY_WEIGHT_MAX, BODY_WEIGHT_MIN } from "@/lib/schemas";
import { api } from "@/lib/trpc";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ReadStatus } from "@/components/read-status";
import { SignInRequired } from "@/components/sign-in-required";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { SessionHistoryCard } from "@/components/progress/session-history-card";
import { Wifi, WifiOff } from "lucide-react";
import { toast } from "@/components/ui/toast";
import { useReportFailure } from "@/hooks/use-report-failure";
import { failureKey } from "@/lib/i18n/failure-key";

const TIMEFRAMES = [
  { value: "week", label: "Week" },
  { value: "month", label: "Month" },
  { value: "year", label: "Year" },
  { value: "all", label: "All time" },
] as const;
const UNITS = [
  { value: "kg", label: "kg" },
  { value: "lbs", label: "lbs" },
] as const;

/** The most to list. One more is read, to know whether there are more. */
const HISTORY_LIMIT = 50;

/** In place of a number that was not read, which is not the same as 0. */
const UNKNOWN = "—";

/** Reads nothing until the account is known, so the reads are always its own. */
export default function ProgressPage() {
  const { status } = useSession();
  if (status === "loading") return <div className="container mx-auto p-6">Loading…</div>;
  if (status !== "authenticated") return <SignInRequired>Sign in to see your progress.</SignInRequired>;
  return <ProgressContent />;
}

function ProgressContent() {
  const [exerciseId, setExerciseId] = useState("");
  const [timeframe, setTimeframe] = useState<(typeof TIMEFRAMES)[number]["value"]>("month");
  const online = useOnline();
  const [bodyWeight, setBodyWeight] = useState("");
  const [unit, setUnit] = useState<"kg" | "lbs">("kg");

  const utils = api.useUtils();

  const exercisesQuery = api.exercise.getAll.useQuery({});
  const historyQuery = api.progress.getSessionHistory.useQuery({ limit: HISTORY_LIMIT + 1, timeframe });
  const recordsQuery = api.progress.getPersonalRecords.useQuery({ timeframe });
  const volumeQuery = api.progress.getVolumeProgression.useQuery({ exerciseId, timeframe }, { enabled: !!exerciseId });
  const oneRmQuery = api.progress.getOneRM.useQuery({ exerciseId }, { enabled: !!exerciseId });
  const durationQuery = api.progress.getDurationSummary.useQuery({ timeframe });
  const report = useReportFailure();
  const logWeight = api.progress.logBodyWeight.useMutation({
    onSuccess: () => {
      setBodyWeight("");
      toast.success("Body weight logged");
      // Home shows the latest one.
      void utils.progress.getBodyWeightHistory.invalidate();
    },
    onError: (error) => report(failureKey(error)),
  });
  const history = (historyQuery.data ?? []).slice(0, HISTORY_LIMIT);
  const hasMore = (historyQuery.data?.length ?? 0) > HISTORY_LIMIT;
  const totalVolume = volumeQuery.data?.reduce((sum, row) => sum + row.volume, 0);
  const weight = Number(bodyWeight);
  const weightIsValid = weight >= BODY_WEIGHT_MIN && weight <= BODY_WEIGHT_MAX;

  return <main className="container mx-auto space-y-6 p-4 sm:p-6"><header className="flex items-start justify-between gap-3"><div><h1 className="text-3xl font-bold">Progress</h1><p className="text-muted-foreground">Reps and Duration metrics stay separate.</p></div><span className="inline-flex items-center gap-1 text-sm text-muted-foreground">{online ? <Wifi className="h-4 w-4" /> : <WifiOff className="h-4 w-4" />}{online ? "Online" : "Offline"}</span></header>
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"><Card><CardHeader><CardTitle className="text-sm">Ended workouts</CardTitle></CardHeader><CardContent><p className="text-2xl font-bold">{historyQuery.data ? `${history.length}${hasMore ? "+" : ""}` : UNKNOWN}</p></CardContent></Card><Card><CardHeader><CardTitle className="text-sm">Reps PR cards</CardTitle></CardHeader><CardContent><p className="text-2xl font-bold">{recordsQuery.data?.length ?? UNKNOWN}</p><p className="text-xs text-muted-foreground">Reps mode only</p></CardContent></Card><Card><CardHeader><CardTitle className="text-sm">Duration sets</CardTitle></CardHeader><CardContent><p className="text-2xl font-bold">{durationQuery.data?.completedDurationSets ?? UNKNOWN}</p></CardContent></Card><Card><CardHeader><CardTitle className="text-sm">Actual seconds</CardTitle></CardHeader><CardContent><p className="text-2xl font-bold">{durationQuery.data?.totalActualSeconds ?? UNKNOWN}</p><p className="text-xs text-muted-foreground">Never treated as reps</p></CardContent></Card></div>
    <Card><CardHeader><CardTitle>Exercise analytics (Reps mode)</CardTitle></CardHeader><CardContent className="space-y-4"><Select aria-label="Exercise" placeholder="Choose an exercise" options={(exercisesQuery.data ?? []).map((exercise) => ({ value: exercise.id, label: exercise.name }))} value={exerciseId} onValueChange={setExerciseId} />{exercisesQuery.isError && <ReadStatus what="exercises" query={exercisesQuery} />}{exerciseId && <div className="grid gap-4 md:grid-cols-2">{oneRmQuery.data && <div className="rounded-lg border p-4"><p className="text-sm text-muted-foreground">Estimated 1RM</p><p className="text-2xl font-bold">{oneRmQuery.data.oneRepMax} kg</p></div>}<div className="rounded-lg border p-4"><p className="text-sm text-muted-foreground">Load × reps volume</p><p className="text-2xl font-bold">{totalVolume === undefined ? UNKNOWN : Math.round(totalVolume * 100) / 100} kg</p></div></div>}</CardContent></Card>
    <Card><CardHeader className="flex-row items-center justify-between"><CardTitle>History</CardTitle><Select aria-label="Timeframe" className="w-32" options={TIMEFRAMES} value={timeframe} onValueChange={setTimeframe} /></CardHeader><CardContent className="space-y-3"><ReadStatus what="workoutHistory" query={historyQuery} />{historyQuery.data && history.length === 0 && <p className="text-sm text-muted-foreground">{timeframe === "all" ? "No ended workouts." : "No ended workouts in this timeframe."}</p>}{history.map((item) => <SessionHistoryCard key={item.id} id={item.id} name={item.templateName} startTime={item.startTime} status={item.status === "Completed" ? "Completed" : "Partial"} totalVolume={item.stats.totalVolume} durationSetCount={item.stats.durationSetCount} totalActualSeconds={item.stats.totalActualSeconds} />)}</CardContent></Card>
    <Card><CardHeader><CardTitle>Body weight</CardTitle></CardHeader><CardContent><div className="flex flex-wrap items-end gap-3"><div><Label htmlFor="body-weight">Weight</Label><Input id="body-weight" type="number" min="0" aria-invalid={!!bodyWeight && !weightIsValid} aria-describedby="body-weight-error" value={bodyWeight} onChange={(event) => setBodyWeight(event.target.value)} /></div><Select aria-label="Unit" className="w-24" options={UNITS} value={unit} onValueChange={setUnit} /><Button onClick={() => logWeight.mutate({ weight, unit })} disabled={!weightIsValid || logWeight.isPending}>Log</Button></div><p id="body-weight-error" className="mt-2 text-sm text-destructive empty:hidden">{!!bodyWeight && !weightIsValid && `Enter a weight from ${BODY_WEIGHT_MIN} to ${BODY_WEIGHT_MAX}.`}</p></CardContent></Card>
  </main>;
}
