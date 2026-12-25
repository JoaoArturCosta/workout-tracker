import { useState, type Dispatch, type SetStateAction } from "react";
import { Link } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { z } from "zod";

import { DraftFields } from "@/components/coaching/draft-fields";
import { useDraftForm, type Typed } from "@/components/coaching/use-draft-form";
import { message } from "@/components/message";
import { ReadStatus } from "@/components/read-status";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { toast } from "@/components/ui/toast";
import { useCoachingStatus } from "@/hooks/use-coaching-status";
import { useDeviceDate } from "@/hooks/use-device-date";
import { useReportFailure } from "@/hooks/use-report-failure";
import { DAY_LIMITS } from "@/lib/coaching/limits";
import { number } from "@/lib/coaching/profile";
import { api } from "@/lib/trpc";

/** Weight is typed in one place: in the check-in with a coach, and here without one. */
export function BodyWeightCard() {
  const t = useTranslations("bodyWeight");
  const checkin = useTranslations("checkin");
  const status = useCoachingStatus();
  const [typed, setTyped] = useState<Typed<"weightKg">>({});
  // The coaching can start while someone types. The server takes today from a client too.
  const isTyping = Object.keys(typed).length > 0;
  return (
    <Card>
      <CardHeader>
        <CardTitle role="heading" aria-level={2}>
          {t("title")}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {!status.data ? (
          <ReadStatus what="coaching" query={status} />
        ) : status.data.relationship && !isTyping ? (
          <>
            <p>{t("inCheckin")}</p>
            <Link to="/check-in" className={buttonVariants({ size: "sm" })}>
              {checkin("open")}
            </Link>
          </>
        ) : (
          <TodayForm typed={typed} setTyped={setTyped} />
        )}
      </CardContent>
    </Card>
  );
}

const LIMITS = { weightKg: DAY_LIMITS.weightKg };
/** Not null, unlike in a check-in: that would clear the weight that is saved already. */
const WeightSchema = z.object({ weightKg: number(LIMITS.weightKg).unwrap() });

function TodayForm({
  typed,
  setTyped,
}: {
  typed: Typed<"weightKg">;
  setTyped: Dispatch<SetStateAction<Typed<"weightKg">>>;
}) {
  const t = useTranslations("bodyWeight");
  const [, readDeviceDate] = useDeviceDate();
  const report = useReportFailure();
  const { checkin } = api.useUtils();
  const saveDay = api.checkin.saveDay.useMutation({
    // Offline it fails at once: a save that waits could arrive on another day.
    networkMode: "always",
    // What was sent is health data.
    gcTime: 0,
    onSuccess: () => toast.success(message("draftForm.saved"), { id: "saved" }),
    // Without a coach every real date is open, so the clock is wrong. There is no
    // other day to choose here.
    onError: (error) =>
      report(error, { overrides: { CHECKIN_DAY_NOT_OPEN: "deviceDateWrong" } }),
    // Home shows the latest one. Also after a failure: only the answer may be lost.
    onSettled: () => void checkin.latestWeight.invalidate(),
  });
  const form = useDraftForm<{ weightKg: number }>({
    limits: LIMITS,
    schema: WeightSchema,
    saved: null,
    typed,
    setTyped,
    save: async (values) => {
      await saveDay.mutateAsync({ date: readDeviceDate(), values });
      return true;
    },
  });
  return <DraftFields form={form} names={["weightKg"]} hint={() => t("oneADay")} />;
}
