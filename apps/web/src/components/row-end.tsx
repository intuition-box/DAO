import type { ReactNode } from "react";

import { ItemActions } from "@waveso/ui/item";

import { cn } from "@/lib/misc";

export interface RowEndProps {
  /** Level with the first line of what it ends, which may take several, rather than with its middle. */
  isTop?: boolean;
  children: ReactNode;
}

/**
 * What a row says beside its title. It goes under the title on a narrow
 * column. On a wide one it ends the line, the stakes and the last of them
 * lined up down the list. The button that peeks, where there is one, stands
 * in the place of the day, or beside the rest.
 */
export function RowEnd({ isTop = false, children }: RowEndProps) {
  return (
    <ItemActions
      className={cn(
        "basis-full flex-wrap gap-x-3 gap-y-1 pl-7.5 text-xs text-muted @2xl:basis-auto @2xl:gap-x-4 @2xl:pl-0 @2xl:*:last:not-[a]:min-w-12 @2xl:*:last:not-[a]:text-right @4xl:*:data-[slot=support]:min-w-60",
        "@2xl:group-has-data-view-peek/view-item:group-hover/view-item:**:data-row-date:opacity-0 @2xl:group-has-[[data-view-peek]:focus-visible]/view-item:**:data-row-date:opacity-0",
        "@2xl:group-has-data-view-peek/view-item:[&:not(:has([data-row-date]))]:pr-7",
        isTop && "leading-5 @2xl:self-start",
      )}
    >
      {children}
    </ItemActions>
  );
}
