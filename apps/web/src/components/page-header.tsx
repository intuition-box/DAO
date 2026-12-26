import type { ReactNode } from "react";

export interface PageHeaderProps {
  title: string;
  /** Beside the title: what one does with the whole page, or how fresh it is. */
  aside?: ReactNode;
  /** What the page is for, in a sentence or two. The links in it take their look from here. */
  children?: ReactNode;
}

/** The top of a page: its name, and what it is for. */
export function PageHeader({ title, aside, children }: PageHeaderProps) {
  return (
    <header>
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-semibold tracking-tight text-contrast">
          {title}
        </h1>
        {aside}
      </div>
      {children && (
        <p className="mt-2 max-w-prose text-base leading-relaxed text-muted [&_a]:rounded-sm [&_a]:text-contrast [&_a]:underline [&_a]:underline-offset-4 [&_a]:focus-visible:ring-3 [&_a]:focus-visible:ring-focus/50 [&_a]:focus-visible:outline-hidden">
          {children}
        </p>
      )}
    </header>
  );
}
