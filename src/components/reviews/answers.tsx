import { useTranslations } from "use-intl";

import { useFieldText } from "@/components/coaching/profile-fields";
import { Changed, useIsChanged } from "@/components/reviews/changed";
import { answerId, lastScoreId } from "@/components/reviews/changes";
import type { TrendWeek } from "@/components/reviews/types";
import { SCORE_LIMITS } from "@/lib/coaching/limits";

type Weekly = TrendWeek["checkin"];

const SCORES = Object.keys(SCORE_LIMITS) as (keyof typeof SCORE_LIMITS)[];

/** The Weekly check-in, each score beside the one of the week before. */
export function Answers({ checkin, before }: { checkin: Weekly; before: Weekly }) {
  const t = useTranslations("review");
  const week = useTranslations("week");
  const text = useFieldText();
  const isNoteChanged = useIsChanged(answerId("summary"));
  if (!checkin) return <p className="text-sm">{week("notSent")}</p>;
  return (
    <div className="space-y-3 text-sm">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3 xl:grid-cols-6">
        {SCORES.map((name) => {
          const last = before?.[name] ?? null;
          return (
            <div key={name} className="flex flex-col justify-between border-b pb-1">
              <dt className="text-muted-foreground">{text.name(name)}</dt>
              <dd className="tabular-nums">
                <span className="text-base font-semibold">
                  <Changed id={answerId(name)}>{checkin[name] ?? "—"}</Changed>
                </span>{" "}
                {last !== null && (
                  <span className="text-xs text-muted-foreground">
                    <Changed id={lastScoreId(name)}>{t("lastScore", { score: last })}</Changed>
                  </span>
                )}
              </dd>
            </div>
          );
        })}
      </dl>
      {(checkin.summary || isNoteChanged) && (
        <p className="max-w-prose break-words whitespace-pre-wrap">
          <Changed id={answerId("summary")}>{checkin.summary || t("noteRemoved")}</Changed>
        </p>
      )}
    </div>
  );
}
