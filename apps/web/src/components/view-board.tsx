import { Fragment, type ReactNode } from "react";

import { CardGrid } from "./card-grid";
import type { ViewEntry, ViewGroup } from "./view-groups";
import { useViewPeek } from "./view-peek-context";

export interface ViewBoardProps<T extends ViewEntry> {
  groups: readonly ViewGroup<T>[];
  /** An item's card. */
  children: (item: T) => ReactNode;
}

/**
 * A view as a board: a column for each group, and a card for each item.
 * Narrower than its columns, it scrolls sideways. A column on its own has
 * the page's width, and lays its cards side by side.
 */
export function ViewBoard<T extends ViewEntry>({
  groups,
  children,
}: ViewBoardProps<T>) {
  const peek = useViewPeek();
  return (
    // out to the page's edges, so a card scrolls off the screen and not off a line in it;
    // the peek covers its end, so it scrolls that much further while one is open
    <div
      data-peeking={peek?.peeked ? "" : undefined}
      className="relative -mx-4 flex snap-x scroll-px-4 items-start gap-3 overflow-x-auto px-4 pb-4 data-peeking:scroll-pr-132 data-peeking:after:absolute data-peeking:after:left-full data-peeking:after:h-px data-peeking:after:w-132"
    >
      {groups.map((group) => (
        <section
          key={group.id}
          aria-label={group.label}
          // its cards lay out by the column's width, not the page's
          className="@container flex min-w-64 flex-1 snap-start flex-col gap-2 rounded-lg bg-secondary/50 p-2"
        >
          <div className="flex min-h-8 flex-wrap items-center gap-2">
            <div className="flex flex-1 items-center gap-2 pl-1.5">
              {group.icon}
              <h2 className="text-sm font-medium text-contrast">
                {group.label}{" "}
                <span className="font-normal text-muted tabular-nums">
                  {group.items.length}
                </span>
              </h2>
            </div>
            {/* on a line of its own in a column too narrow for the name and it */}
            <div className="flex *:grow empty:hidden @max-xs:w-full">
              {group.action}
            </div>
          </div>
          {group.items.length === 0 ? (
            <p className="px-1.5 pb-2 text-sm text-muted">None right now.</p>
          ) : (
            <CardGrid isTight>
              {group.items.map((item) => (
                <Fragment key={item.id}>{children(item)}</Fragment>
              ))}
            </CardGrid>
          )}
        </section>
      ))}
    </div>
  );
}
