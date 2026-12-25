import { useTranslations } from "use-intl";

import { useFieldText, type FieldName } from "@/components/coaching/profile-fields";
import type { DraftForm } from "@/components/coaching/use-draft-form";
import { useLocaleChoice } from "@/components/locale-provider";
import { Button } from "@/components/ui/button";
import { DecimalInput } from "@/components/ui/decimal-input";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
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
}: {
  form: DraftForm<Name>;
  names: readonly Name[];
  /** What was typed cannot be saved now. */
  disabled?: boolean;
}) {
  const t = useTranslations("draftForm");
  const text = useFieldText();
  const refusal = useRefusal();
  return (
    <form noValidate className="space-y-4" onSubmit={(event) => void form.submit(event)}>
      <div className="grid items-start gap-4 sm:grid-cols-2">
        {names.map((name) => {
          const { limit, refused, typed, control } = form.field(name);
          const long = "maxLength" in limit && limit.maxLength > ONE_LINE;
          return (
            <Field key={name} invalid={refused} className={cn("gap-2", long && "sm:col-span-2")}>
              <FieldLabel htmlFor={control.id}>{text.label(name)}</FieldLabel>
              {"decimals" in limit ? (
                <DecimalInput
                  {...control}
                  typed={typed}
                  inputMode={limit.decimals === 0 ? "numeric" : "decimal"}
                />
              ) : long ? (
                <Textarea {...control} />
              ) : (
                <Input {...control} type={"min" in limit ? "date" : "text"} autoComplete="off" />
              )}
              <FieldError>{refusal(limit)}</FieldError>
            </Field>
          );
        })}
      </div>
      <Button type="submit" disabled={disabled || !form.canSave}>
        {t("save")}
      </Button>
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
