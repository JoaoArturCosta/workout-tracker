import { useCallback, useLayoutEffect, useRef, type FocusEvent, type RefObject } from "react";

/**
 * Typing replaces a value nobody typed: 10 typed over a prefilled 8 is not 810.
 * The field is selected on focus. If another value takes its place, or the
 * field is pressed again, the browser drops the selection, so select it again.
 * Once something is typed, another press places the caret.
 */
export function useReplacedByTyping(ref: RefObject<HTMLInputElement | null>, shown: string, isTyped: boolean) {
  const typedRef = useRef(isTyped);
  const selectUntyped = useCallback(() => {
    if (!typedRef.current && ref.current && ref.current === document.activeElement) ref.current.select();
  }, [ref]);

  useLayoutEffect(() => {
    typedRef.current = isTyped;
    selectUntyped();
  }, [isTyped, selectUntyped, shown]);

  return {
    onFocus: (event: FocusEvent<HTMLInputElement>) => event.currentTarget.select(),
    // Chrome moves the caret when a press on a selection is released, so drop
    // the selection first. Preventing either event breaks the arrows of a number
    // field, and a timer after the release can lose to the first key.
    onMouseDown: () => {
      if (isTyped) return;
      window.getSelection()?.removeAllRanges();
      document.addEventListener("mouseup", selectUntyped, { capture: true, once: true });
    },
  };
}
