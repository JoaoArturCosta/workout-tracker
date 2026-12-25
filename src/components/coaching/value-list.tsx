import { useFieldText, type FieldName, type FieldValue } from "@/components/coaching/profile-fields";
import type { Limit } from "@/lib/coaching/limits";
import { cn } from "@/lib/utils";

/** Values to read, in the order of `limits`. */
export function ValueList<Name extends FieldName>({
  limits,
  values,
  blank,
}: {
  limits: { readonly [name in Name]: Limit };
  values: { readonly [name in Name]: FieldValue };
  /** Stands for a value that is not there. Without it, the field is left out. */
  blank?: string;
}) {
  const text = useFieldText();
  const names = (Object.keys(limits) as Name[]).filter(
    (name) => blank !== undefined || values[name] !== null
  );
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm sm:grid-cols-3">
      {names.map((name) => (
        <div
          key={name}
          className={cn("min-w-0 break-words", "maxLength" in limits[name] && "col-span-full")}
        >
          <dt className="text-muted-foreground">{text.name(name)}</dt>
          <dd className={values[name] === null ? "text-muted-foreground" : "whitespace-pre-wrap font-medium"}>
            {text.value(name, limits[name], values[name]) ?? blank}
          </dd>
        </div>
      ))}
    </dl>
  );
}
