import { useTranslations } from "use-intl";

import { Button } from "@/components/ui/button";

interface ReadStatusProps {
  what:
    | "templates"
    | "template"
    | "exercises"
    | "workoutHistory"
    | "weeklyNumbers"
    | "recentActivity"
    | "alertSettings"
    | "invite"
    | "clients"
    | "inbox"
    | "client"
    | "coaching"
    | "profile"
    | "clientProfile"
    | "programme"
    | "training"
    | "checkin"
    | "feedback"
    | "clientCheckins"
    | "review";
  query: {
    data: unknown;
    isError: boolean;
    fetchStatus: "fetching" | "paused" | "idle";
    refetch: () => unknown;
  };
}

/**
 * Stands in for data that is not here, so that it never looks empty. Shows
 * nothing once there is data, even if a later refresh failed.
 */
export function ReadStatus({ what, query }: ReadStatusProps) {
  const t = useTranslations("readStatus");
  if (query.data !== undefined) return null;
  if (query.fetchStatus === "paused") {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {t(`${what}.offline`)}
      </p>
    );
  }
  if (!query.isError) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {t(`${what}.loading`)}
      </p>
    );
  }
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 text-sm">
      <p className="text-destructive">{t(`${what}.failed`)}</p>
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() => void query.refetch()}
      >
        {t("tryAgain")}
      </Button>
    </div>
  );
}
