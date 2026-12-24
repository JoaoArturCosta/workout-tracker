import { useRef, type ComponentProps, type RefObject } from "react";

import { Input } from "@/components/ui/input";
import { useReplacedByTyping } from "@/hooks/use-replaced-by-typing";

/**
 * A number typed with a comma or a point. Not `type="number"`, which refuses the
 * comma in some browsers and languages. Read it with `parseDecimal` or
 * `parseInteger`.
 */
export function DecimalInput({
  ref,
  value,
  typed,
  ...props
}: Omit<ComponentProps<typeof Input>, "ref" | "type" | "value" | "onFocus" | "onMouseDown"> & {
  ref?: RefObject<HTMLInputElement | null>;
  value: string;
  /** Someone typed the value. Until then, typing replaces all of it. */
  typed: boolean;
}) {
  const own = useRef<HTMLInputElement>(null);
  const input = ref ?? own;
  const replaced = useReplacedByTyping(input, value, typed);
  return (
    <Input
      ref={input}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      value={value}
      {...replaced}
      {...props}
    />
  );
}
