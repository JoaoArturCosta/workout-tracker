import type { ReactNode } from "react";

/** One part of the review, below its heading. */
export function Section({
  title,
  about,
  children,
}: {
  title: string;
  /** How to read it. */
  about?: string;
  children: ReactNode;
}) {
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <h2 className="font-semibold">{title}</h2>
        {about && <p className="text-xs text-muted-foreground">{about}</p>}
      </div>
      {children}
    </section>
  );
}
