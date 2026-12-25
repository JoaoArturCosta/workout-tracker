import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { useLocaleChoice } from "@/components/locale-provider";
import { formatDate, formatPlainDate } from "@/lib/i18n/format";
import { useSession } from "@/lib/session-client";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { AccountDeletedNotice } from "@/components/account-deleted-notice";
import { CheckinCard } from "@/components/checkins/checkin-card";
import { FeedbackCard } from "@/components/checkins/feedback-card";
import { CoachCard } from "@/components/coaching/coach-card";
import { useFieldText } from "@/components/coaching/profile-fields";
import { ReadStatus } from "@/components/read-status";
import { StoredWorkouts } from "@/components/sessions/stored-workouts";
import { SignInRequired } from "@/components/sign-in-required";
import {
  CardSkeleton,
  StatCardSkeleton,
} from "@/components/ui/loading-skeleton";
import { useDeviceDate } from "@/hooks/use-device-date";
import { useSignIn } from "@/hooks/use-sign-in";
import { useStartWorkout } from "@/hooks/use-start-workout";
import { DAY_LIMITS } from "@/lib/coaching/limits";
import { api } from "@/lib/trpc";
import type { Template, TemplateExercise, Session } from "@/lib/types";
import {
  Dumbbell,
  Target,
  TrendingUp,
  Play,
  BarChart3,
  Plus,
  Calendar,
  Activity,
  Clock,
  Zap,
  ArrowRight,
} from "lucide-react";

export default function HomePage() {
  const t = useTranslations("home");
  const muscleGroup = useTranslations("muscleGroup");
  const workoutStatus = useTranslations("workoutStatus");
  const { locale } = useLocaleChoice();
  const text = useFieldText();
  const [today] = useDeviceDate();
  const auth = useSession();
  const signIn = useSignIn();
  const { data: session, status } = auth;
  const [currentTime, setCurrentTime] = useState(new Date());

  // Update time every minute for greeting
  useEffect(() => {
    const timer = setInterval(() => setCurrentTime(new Date()), 60000);
    return () => clearInterval(timer);
  }, []);

  // Optimized queries with proper loading states
  const templatesQuery = api.template.getAll.useQuery(
    undefined,
    { enabled: !!session, staleTime: 5 * 60 * 1000 } // Cache for 5 minutes
  );
  const templates = templatesQuery.data;

  const recentQuery = api.session.getHistory.useQuery(
    { limit: 3 },
    { enabled: !!session, staleTime: 2 * 60 * 1000 } // Cache for 2 minutes
  );
  const recentSession = recentQuery.data;

  const weightQuery = api.checkin.latestWeight.useQuery(
    undefined,
    { enabled: !!session, staleTime: 10 * 60 * 1000 } // Cache for 10 minutes
  );
  const latestWeight = weightQuery.data;

  const weekQuery = api.progress.getSessionHistory.useQuery(
    { timeframe: "week", limit: 50 },
    { enabled: !!session, staleTime: 5 * 60 * 1000 }
  );
  const weeklyStats = weekQuery.data;

  const { startWorkout, canStart } = useStartWorkout();

  const getGreeting = () => {
    const hour = currentTime.getHours();
    if (hour < 12) return "goodMorning";
    if (hour < 17) return "goodAfternoon";
    return "goodEvening";
  };

  const getMuscleGroupColor = (muscleGroup: string) => {
    const colors: Record<string, string> = {
      chest: "bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200",
      back: "bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200",
      shoulders:
        "bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-200",
      arms: "bg-purple-100 text-purple-800 dark:bg-purple-900 dark:text-purple-200",
      legs: "bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-200",
      core: "bg-orange-100 text-orange-800 dark:bg-orange-900 dark:text-orange-200",
    };
    return (
      colors[muscleGroup] ||
      "bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-200"
    );
  };

  if (status === "loading") {
    return (
      <div className="container mx-auto p-4 sm:p-6 space-y-6 sm:space-y-8">
        <div className="space-y-4">
          <div className="h-8 bg-muted rounded w-64 animate-pulse" />
          <div className="h-4 bg-muted rounded w-96 animate-pulse" />
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <StatCardSkeleton />
          <StatCardSkeleton />
          <StatCardSkeleton />
          <StatCardSkeleton />
        </div>
        <div className="grid gap-6 md:grid-cols-2">
          <CardSkeleton />
          <CardSkeleton />
        </div>
      </div>
    );
  }

  if (auth.status === "unauthenticated" && auth.reason === "unreachable") {
    return (
      <>
        <div className="container mx-auto space-y-6 px-4 pt-4 empty:hidden sm:px-6 sm:pt-6"><AccountDeletedNotice /><StoredWorkouts /></div>
        <SignInRequired>{t("signInPrompt")}</SignInRequired>
      </>
    );
  }

  if (!session) {
    return (
      <>
      <div className="container mx-auto space-y-6 px-4 pt-4 empty:hidden sm:px-6 sm:pt-6"><AccountDeletedNotice /><StoredWorkouts /></div>
      <div className="min-h-[90vh] flex items-center justify-center">
        <div className="text-center space-y-6 max-w-2xl mx-auto p-6">
          <div className="space-y-4">
            <div className="flex justify-center">
              <div className="p-4 bg-primary/10 rounded-full">
                <Dumbbell className="h-16 w-16 text-primary" />
              </div>
            </div>
            <h1 className="text-3xl sm:text-4xl lg:text-5xl font-bold tracking-tight">
              {t("heroTitle")}
            </h1>
            <p className="text-lg sm:text-xl text-muted-foreground max-w-md mx-auto">
              {t("heroBody")}
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 max-w-3xl mx-auto text-sm">
            <div className="text-center p-4 border rounded-lg">
              <Target className="h-8 w-8 text-primary mx-auto mb-2" />
              <h3 className="font-medium">{t("planWorkouts")}</h3>
              <p className="text-muted-foreground">{t("planWorkoutsBody")}</p>
            </div>
            <div className="text-center p-4 border rounded-lg">
              <Activity className="h-8 w-8 text-primary mx-auto mb-2" />
              <h3 className="font-medium">{t("trackSessions")}</h3>
              <p className="text-muted-foreground">{t("trackSessionsBody")}</p>
            </div>
            <div className="text-center p-4 border rounded-lg">
              <BarChart3 className="h-8 w-8 text-primary mx-auto mb-2" />
              <h3 className="font-medium">{t("seeProgress")}</h3>
              <p className="text-muted-foreground">{t("seeProgressBody")}</p>
            </div>
          </div>

          <div className="space-y-4">
            <Button size="lg" className="text-lg px-8 py-6" onClick={() => void signIn()}>
              {t("getStarted")}
              <ArrowRight className="ml-2 h-5 w-5" />
            </Button>
            <p className="text-sm text-muted-foreground">
              {t("signInWithGoogle")}
            </p>
          </div>
        </div>
      </div>
      </>
    );
  }

  const totalWeeklyVolume =
    weeklyStats?.reduce(
      (sum: number, session: { stats?: { totalVolume?: number } }) =>
        sum + (session.stats?.totalVolume || 0),
      0
    ) || 0;

  const averageSessionDuration = weeklyStats?.length
    ? Math.round(
        weeklyStats.reduce(
          (sum: number, session: { durationMinutes: number | null }) =>
            sum + (session.durationMinutes || 0),
          0
        ) / weeklyStats.length
      )
    : 0;

  return (
    <div className="container mx-auto p-4 sm:p-6 space-y-6 sm:space-y-8">
      {/* Welcome Header */}
      <div className="space-y-2">
        <h1 className="text-2xl sm:text-3xl font-bold">
          {t(getGreeting(), {
            name: session.user?.name?.split(" ")[0] || t("athlete"),
          })}
        </h1>
        <p className="text-muted-foreground">
          {t("intro")}
        </p>
      </div>

      <StoredWorkouts />
      <FeedbackCard userId={session.user.id} />
      <CheckinCard />
      <CoachCard userId={session.user.id} />

      {/* Quick Stats */}
      {!weeklyStats && !weekQuery.isLoading ? (
        <ReadStatus what="weeklyNumbers" query={weekQuery} />
      ) : (
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {!weeklyStats ? (
          <>
            <StatCardSkeleton />
            <StatCardSkeleton />
            <StatCardSkeleton />
            <StatCardSkeleton />
          </>
        ) : (
          <>
            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">{t("thisWeek")}</CardTitle>
                <Calendar className="h-4 w-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div className="text-xl sm:text-2xl font-bold">
                  {weeklyStats.length}
                </div>
                <p className="text-xs text-muted-foreground">
                  {t("sessionsCompleted")}
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">
                  {t("weeklyVolume")}
                </CardTitle>
                <Activity className="h-4 w-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div className="text-xl sm:text-2xl font-bold">
                  {Math.round(totalWeeklyVolume)}
                </div>
                <p className="text-xs text-muted-foreground">{t("totalLifted")}</p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">
                  {t("averageDuration")}
                </CardTitle>
                <Clock className="h-4 w-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div className="text-xl sm:text-2xl font-bold">
                  {averageSessionDuration}
                </div>
                <p className="text-xs text-muted-foreground">
                  {t("minutesPerSession")}
                </p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-sm font-medium">
                  {t("currentWeight")}
                </CardTitle>
                <TrendingUp className="h-4 w-4 text-muted-foreground" />
              </CardHeader>
              <CardContent>
                <div className="text-lg sm:text-xl font-bold">
                  {latestWeight
                    ? text.value("weightKg", DAY_LIMITS.weightKg, latestWeight.weightKg)
                    : latestWeight === null
                      ? t("noData")
                      : "—"}
                </div>
                <p className="text-xs text-muted-foreground">
                  {latestWeight && latestWeight.date !== today
                    ? t("bodyWeightOn", { date: formatPlainDate(locale, latestWeight.date) })
                    : t("bodyWeight")}
                </p>
              </CardContent>
            </Card>
          </>
        )}
      </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Quick Actions */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Zap className="h-5 w-5" />
              {t("quickActions")}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <Link to="/sessions" className={buttonVariants({ className: "w-full justify-start h-12" })}>
                <Play className="h-4 w-4 mr-2" />
                {t("startNewWorkout")}
              </Link>
            <Link to="/templates" className={buttonVariants({ variant: "outline", className: "w-full justify-start h-12" })}>
                <Plus className="h-4 w-4 mr-2" />
                {t("createTemplate")}
              </Link>
            <Link to="/progress" className={buttonVariants({ variant: "outline", className: "w-full justify-start h-12" })}>
                <BarChart3 className="h-4 w-4 mr-2" />
                {t("viewProgress")}
              </Link>
          </CardContent>
        </Card>

        {/* Workout Templates */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle className="flex items-center gap-2">
              <Target className="h-5 w-5" />
              {t("yourTemplates")}
            </CardTitle>
            <Link to="/templates" className={buttonVariants({ variant: "ghost", size: "sm" })}>{t("viewAll")}</Link>
          </CardHeader>
          <CardContent>
            {templatesQuery.isLoading ? (
              <div className="space-y-3">
                {Array.from({ length: 3 }).map((_, i) => (
                  <div
                    key={i}
                    className="h-12 bg-muted rounded animate-pulse"
                  />
                ))}
              </div>
            ) : !templates ? (
              <ReadStatus what="templates" query={templatesQuery} />
            ) : templates.length === 0 ? (
              <div className="text-center py-8">
                <Target className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
                <p className="text-muted-foreground mb-4">{t("noTemplates")}</p>
                <Link to="/templates" className={buttonVariants()}>
                    <Plus className="h-4 w-4 mr-2" />
                    {t("createFirstTemplate")}
                  </Link>
              </div>
            ) : (
              <div className="space-y-3">
                {templates.slice(0, 3).map((template: Template) => (
                  <div
                    key={template.id}
                    className="flex items-center justify-between p-3 border rounded-lg hover:bg-muted/50 transition-colors"
                  >
                    <div className="flex items-center gap-3">
                      <div className="text-lg font-bold text-primary">
                        {template.dayNumber}
                      </div>
                      <div>
                        <div className="font-medium">{template.name}</div>
                        <div className="text-sm text-muted-foreground flex flex-wrap gap-1">
                          {template.template_exercises
                            ?.slice(0, 2)
                            .map((te: TemplateExercise, idx: number) => (
                              <Badge
                                key={idx}
                                variant="outline"
                                className={`text-xs ${getMuscleGroupColor(
                                  te.exercise?.muscleGroup as string
                                )}`}
                              >
                                {te.exercise && muscleGroup(te.exercise.muscleGroup)}
                              </Badge>
                            ))}
                          {template.template_exercises?.length > 2 && (
                            <Badge variant="outline" className="text-xs">
                              +{template.template_exercises.length - 2}
                            </Badge>
                          )}
                        </div>
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={t("startTemplate", { name: template.name })}
                      disabled={!canStart}
                      onClick={() => void startWorkout(template.id)}
                    >
                      <Play className="h-4 w-4" />
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Recent Activity */}
      {!recentSession && recentQuery.isError && (
        <ReadStatus what="recentActivity" query={recentQuery} />
      )}
      {recentSession && recentSession.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Activity className="h-5 w-5" />
              {t("recentActivity")}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-4">
              {recentSession.map((session: Session) => (
                <div
                  key={session.id}
                  className="flex items-center justify-between p-4 border rounded-lg"
                >
                  <div>
                    <div className="font-medium">
                    {session.templateName ||
                      t("day", { day: session.templateDayNumber ?? "—" })}
                    </div>
                    <div className="text-sm text-muted-foreground">
                      {session.startTime &&
                        formatDate(locale, new Date(session.startTime))}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-bold">
                      {t("minutes", { minutes: session.durationMinutes || 0 })}
                    </div>
                    <div className="text-sm text-muted-foreground">
                      {workoutStatus(session.status)}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
