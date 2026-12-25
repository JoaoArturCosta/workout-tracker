import { createContext, useContext, type ReactNode } from "react";
import { useTranslations } from "use-intl";

/** The ids of the values that changed while the page was open. See `changesOf`. */
export const ChangesContext = createContext<readonly string[]>([]);

export const useIsChanged = (id: string) => useContext(ChangesContext).includes(id);

/** Marks a value if it changed while the page was open. */
export function Changed({ id, children }: { id: string; children: ReactNode }) {
  const t = useTranslations("review");
  if (!useIsChanged(id) || children === null) return children;
  return (
    <mark
      id={id}
      // The message about the changes leads here.
      tabIndex={-1}
      className="box-decoration-clone rounded-sm bg-amber-200 px-1 text-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-amber-900"
    >
      {children} <span className="sr-only">{t("changed")}</span>
    </mark>
  );
}
