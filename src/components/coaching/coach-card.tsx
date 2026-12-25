import { useEffect } from "react";
import { Link } from "@tanstack/react-router";
import { UserCheck } from "lucide-react";
import { useTranslations } from "use-intl";

import { Terms } from "@/components/coaching/terms";
import { ReadStatus } from "@/components/read-status";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useConfirm } from "@/components/ui/confirm";
import { useCoachingStatus } from "@/hooks/use-coaching-status";
import { useReportFailure } from "@/hooks/use-report-failure";
import { api } from "@/lib/trpc";

/**
 * Home's card for a person with a coach. Most people have none, so a failure
 * says something only to those this device has seen with one.
 */
export function CoachCard({ userId }: { userId: string }) {
  const t = useTranslations("yourCoach");
  const confirm = useConfirm();
  const report = useReportFailure();
  const { coaching } = api.useUtils();
  const status = useCoachingStatus();
  const relationship = status.data?.relationship;
  const coached = status.data && status.data.relationship !== null;
  useEffect(() => {
    if (coached !== undefined) rememberCoached(userId, coached);
  }, [userId, coached]);
  const end = api.coaching.end.useMutation({
    // Offline it fails at once instead of waiting for a connection.
    networkMode: "always",
    onSuccess: () => coaching.status.invalidate(),
    onError: (error) => {
      report(error);
      // The coach may have ended it first.
      void coaching.status.invalidate();
    },
  });

  if (!status.data) {
    return wasCoached(userId) ? <ReadStatus what="coaching" query={status} /> : null;
  }
  if (!relationship) return null;

  const { relationshipId, coachName: coach, startDate, checkinWeekday } = relationship;
  return (
    <Card>
      <CardHeader>
        <CardTitle role="heading" aria-level={2} className="flex items-center gap-2">
          <UserCheck className="h-5 w-5" />
          {t("title")}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="break-words text-lg font-medium">{coach}</p>
        <Terms startDate={startDate} checkinWeekday={checkinWeekday} />
        <div className="flex flex-wrap gap-2">
          <Link to="/profile" className={buttonVariants({ size: "sm" })}>
            {t("profile")}
          </Link>
          <Button
            variant="outline"
            size="sm"
            disabled={end.isPending}
            onClick={async () => {
              const yes = await confirm({
                title: t("endTitle", { coach }),
                description: t("endBody", { coach }),
                confirmLabel: t("end"),
                destructive: true,
              });
              if (yes) end.mutate({ relationshipId });
            }}
          >
            {t("end")}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

const coachedKey = (userId: string) => `coached:${userId}`;

/** Whether this device has seen the person with a coach. */
export function wasCoached(userId: string): boolean {
  try {
    return window.localStorage.getItem(coachedKey(userId)) !== null;
  } catch {
    return false;
  }
}

function rememberCoached(userId: string, coached: boolean) {
  try {
    if (coached) window.localStorage.setItem(coachedKey(userId), "1");
    else window.localStorage.removeItem(coachedKey(userId));
  } catch {}
}
