import { useId, useState, type FormEvent, type SyntheticEvent } from "react";
import type { ZodType, ZodTypeDef } from "zod";

import { isDate, isNumber, type FieldName, type FieldValue } from "@/components/coaching/profile-fields";
import { useLocaleChoice } from "@/components/locale-provider";
import { useAfterClick } from "@/hooks/use-after-click";
import type { Limit } from "@/lib/coaching/limits";
import { formatDecimal, parseDecimal } from "@/lib/i18n/format";

/** Only the fields someone changed, as typed. The others follow what is stored. */
export type Typed<Name extends string> = { readonly [name in Name]?: string };

/** Half a date. The browser gives it as an empty value, which would clear the field. */
const INCOMPLETE = "incomplete";
const textOf = (input: Control) =>
  input.type === "date" && input.validity.badInput ? INCOMPLETE : input.value;

type Control = HTMLInputElement | HTMLTextAreaElement;
type ControlEvent = SyntheticEvent<Control>;

interface DraftFormOptions<Values> {
  limits: { readonly [name in keyof Values]: Limit };
  schema: { shape: { [name in keyof Values]: ZodType<Values[name] | undefined, ZodTypeDef, unknown> } };
  /** What is stored, or null before the first save. */
  saved: Values | null;
  typed: Typed<keyof Values & FieldName>;
  setTyped: (change: (now: Typed<keyof Values & FieldName>) => Typed<keyof Values & FieldName>) => void;
  /** An earlier form with these drafts is still saving them. */
  stillSaving?: boolean;
  /**
   * Saves the typed fields and reads what is stored again. False when either
   * failed: what was typed then stays. The caller reports the failure.
   */
  save: (changes: Partial<Values>) => Promise<boolean>;
}

export function useDraftForm<Values extends { [name in FieldName]?: FieldValue }>({
  limits,
  schema,
  saved,
  typed,
  setTyped,
  stillSaving = false,
  save,
}: DraftFormOptions<Values>) {
  type Name = keyof Values & FieldName;
  const { locale } = useLocaleChoice();
  const id = useId();
  const afterClick = useAfterClick();
  const [savingHere, setSavingHere] = useState(false);
  const saving = savingHere || stillSaving;
  // Refused fields that were left or that stopped a save. They are explained
  // until they are valid, so never while typing a new value.
  const [reported, setReported] = useState<Name[]>([]);
  // Until it is left: 9000 over a stored 900 passes 900, and must not start again.
  const [typingIn, setTypingIn] = useState<Name | null>(null);

  /** The value to save, or undefined for a text that is not one. */
  const read = (name: Name, text: string): Values[Name] | undefined => {
    const limit = limits[name];
    let value: FieldValue = text.trim() || null;
    if (value !== null && "decimals" in limit) {
      value = parseDecimal(value, limit.decimals as 0 | 1 | 2);
      if (value === null) return undefined;
    }
    return schema.shape[name].safeParse(value).data;
  };
  const readAll = (texts: Typed<Name>) => {
    const changes: Partial<Values> = {};
    const refused: Name[] = [];
    for (const name of Object.keys(limits) as Name[]) {
      const text = texts[name];
      if (text === undefined) {
        // Nobody filled it in yet, and it can't be empty.
        if ((saved?.[name] ?? null) === null && read(name, "") === undefined) refused.push(name);
        continue;
      }
      const value = read(name, text);
      if (value === undefined) refused.push(name);
      else changes[name] = value;
    }
    return { changes, refused };
  };
  const { changes, refused } = readAll(typed);
  const fieldId = (name: Name) => `${id}-${name}`;

  /** What a field holds while nobody typed in it. */
  const shownIn = (name: Name) => {
    const stored = saved?.[name] ?? null;
    return isNumber(limits[name]) && stored !== null
      ? formatDecimal(locale, stored)
      : String(stored ?? "");
  };

  const type = (name: Name, text: string) => {
    const stillRefused = readAll({ ...typed, [name]: text }).refused;
    setReported((now) =>
      now.filter((other) => refused.includes(other) && stillRefused.includes(other))
    );
    // A field that was put back follows what is stored again, which can be newer
    // elsewhere. Not during a save: then it is a change to what is being saved.
    const putBack = !saving && text === shownIn(name);
    setTyped((now) => {
      const next: { [name in Name]?: string } = { ...now };
      if (putBack) delete next[name];
      else next[name] = text;
      return next;
    });
    setTypingIn(name);
  };
  /** Half a date in an empty field is no change to the browser. */
  const noteHalfDate = (name: Name, input: Control) => {
    const text = textOf(input);
    if ((text === INCOMPLETE) !== (typed[name] === INCOMPLETE)) type(name, text);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    if (refused.length > 0) {
      setReported(refused);
      document.getElementById(fieldId(refused[0]))?.focus();
      return;
    }
    setSavingHere(true);
    const stored = await save(changes).catch(() => false);
    if (stored) {
      // Keep anything typed since.
      setTyped((now) =>
        Object.fromEntries(
          Object.entries(now).filter(([name, text]) => text !== typed[name as Name])
        ) as Typed<Name>
      );
    }
    setSavingHere(false);
  };

  return {
    submit,
    canSave: !saving && Object.keys(typed).length > 0,
    field: (name: Name) => {
      const limit = limits[name];
      const text = typed[name];
      return {
        limit,
        refused: reported.includes(name) && refused.includes(name),
        typed: text !== undefined || typingIn === name,
        control: {
          id: fieldId(name),
          value: text === undefined ? shownIn(name) : isDate(limit) && text === INCOMPLETE ? "" : text,
          onChange: ({ currentTarget }: ControlEvent) => type(name, textOf(currentTarget)),
          onKeyUp: ({ currentTarget }: ControlEvent) => noteHalfDate(name, currentTarget),
          onBlur: ({ currentTarget }: ControlEvent) => {
            noteHalfDate(name, currentTarget);
            setTypingIn(null);
            const left = typed[name] ?? (textOf(currentTarget) === INCOMPLETE ? INCOMPLETE : undefined);
            if (left !== undefined && read(name, left) === undefined) {
              afterClick(() => setReported((now) => [...now, name]));
            }
          },
        },
      };
    },
  };
}

export type DraftForm<Name extends FieldName> = Omit<
  ReturnType<typeof useDraftForm<{ [name in Name]: FieldValue }>>,
  "field"
> & {
  field: (name: Name) => ReturnType<ReturnType<typeof useDraftForm>["field"]>;
};
