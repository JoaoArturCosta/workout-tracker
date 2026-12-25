import { useTranslations } from "use-intl";

import { useFieldText, type FieldName } from "@/components/coaching/profile-fields";
import type { DraftForm } from "@/components/coaching/use-draft-form";
import { useLocaleChoice } from "@/components/locale-provider";
import { Button } from "@/components/ui/button";
import { DecimalInput } from "@/components/ui/decimal-input";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { Limit } from "@/lib/coaching/limits";
import { formatDecimal, formatPlainDate } from "@/lib/i18n/format";
import { cn } from "@/lib/utils";

/** Longer texts get a field that grows. */
const ONE_LINE = 100;

/** The fields of a draft form and its button. */
export function DraftFields<Name extends FieldName>({
  form,
  names,
  disabled = false,
  readOnly = false,
  labels = {},
  hint,
  compact = false,
  save,
}: {
  form: DraftForm<Name>;
  names: readonly Name[];
  /** What was typed cannot be saved now. */
  disabled?: boolean;
  /** The values can only be read, so there is no button either. */
  readOnly?: boolean;
  /** Other words for some fields. */
  labels?: { readonly [name in Name]?: string };
  /** Stands under a field. */
  hint?: (name: Name) => string | null;
  /** Two short fields in a row on a phone too. */
  compact?: boolean;
  /** What the button says. */
  save?: string;
}) {
  const t = useTranslations("draftForm");
  const text = useFieldText();
  const refusal = useRefusal();
  return (
    <form noValidate className="space-y-4" onSubmit={(event) => void form.submit(event)}>
      <div className={cn("grid items-start gap-4 sm:grid-cols-2", compact && "grid-cols-2")}>
        {names.map((name) => {
          const { limit, refused, typed, control } = form.field(name);
          const long = "maxLength" in limit && limit.maxLength > ONE_LINE;
          const about = hint?.(name);
          return (
            <Field
              key={name}
              invalid={refused}
              // The two rows are the grid's own, so a label on two lines moves its neighbour too.
              className={cn(
                "row-span-2 grid grid-rows-subgrid gap-2",
                readOnly && "[&_input]:bg-muted [&_textarea]:bg-muted",
                long && (compact ? "col-span-2" : "sm:col-span-2")
              )}
            >
              <FieldLabel htmlFor={control.id} className="self-end">
                {labels[name] ?? text.label(name)}
              </FieldLabel>
              <div className="space-y-2">
                {"decimals" in limit ? (
                  <DecimalInput
                    {...control}
                    typed={typed}
                    readOnly={readOnly}
                    inputMode={limit.decimals === 0 ? "numeric" : "decimal"}
                  />
                ) : long ? (
                  <Textarea {...control} readOnly={readOnly} />
                ) : (
                  <Input
                    {...control}
                    type={"min" in limit ? "date" : "text"}
                    readOnly={readOnly}
                    autoComplete="off"
                  />
                )}
                {about && <FieldDescription>{about}</FieldDescription>}
                <FieldError>{refusal(limit)}</FieldError>
              </div>
            </Field>
          );
        })}
      </div>
      {!readOnly && (
        <Button type="submit" disabled={disabled || !form.canSave}>
          {save ?? t("save")}
        </Button>
      )}
    </form>
  );
}

/** Says what a field takes. */
function useRefusal() {
  const t = useTranslations("draftForm");
  const { locale } = useLocaleChoice();
  return (limit: Limit) => {
    if ("maxLength" in limit) return t("textRefused", { max: String(limit.maxLength) });
    if (!("decimals" in limit)) {
      return t("dateRefused", {
        min: formatPlainDate(locale, limit.min),
        max: formatPlainDate(locale, limit.max),
      });
    }
    const range = {
      min: formatDecimal(locale, limit.min),
      max: formatDecimal(locale, limit.max),
    };
    return limit.decimals === 0
      ? t("wholeRefused", range)
      : t("decimalRefused", { ...range, decimals: limit.decimals });
  };
}
