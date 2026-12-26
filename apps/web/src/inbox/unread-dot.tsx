import type { ReactNode } from "react";

import { cn } from "@/lib/misc";

export interface UnreadDotProps {
  /** Where it stands, and its size where there is little room. */
  className: string;
  /** What it means, for who can't see it, unless something else says it. */
  children?: ReactNode;
}

/** The dot on what is unread, in the brand's step that reads on both themes, as words do. */
export function UnreadDot({ className, children }: UnreadDotProps) {
  return (
    <span
      aria-hidden={!children}
      className={cn(
        "pointer-events-none absolute size-2 rounded-full bg-current text-success",
        className,
      )}
    >
      {children && <span className="sr-only">{children}</span>}
    </span>
  );
}
