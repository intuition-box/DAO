import { useState, type ReactNode } from "react";

import { Button } from "@waveso/ui/button";
import { Skeleton } from "@waveso/ui/skeleton";

import { CardGrid } from "./card-grid";
import { Peek } from "./peek";
import { usePeek } from "./use-peek";
import { ViewBar, type ViewBarProps } from "./view-bar";
import { ViewBoard } from "./view-board";
import { idsOf, type ViewEntry, type ViewGroup } from "./view-groups";
import { ViewList } from "./view-list";
import { ViewPeekContext } from "./view-peek-context";

/** How a view lays out what it lists. */
export type ViewLayout = "list" | "board" | "cards";

/** What a view opens of an item, and its peek shows: its page, by its name. */
export interface ViewPage {
  href: string;
  title: string;
}

export interface ViewProps<T extends ViewEntry> {
  /** What it lists, in the plural, "quests". */
  noun: string;
  /** Its controls. None when there is nothing to search, narrow or order. */
  bar?: Omit<ViewBarProps, "noun">;
  /** All it may list, whatever it is narrowed to: what the peek shows stays. */
  items: readonly T[];
  /** What it lists now, group by group, in the order they are shown. */
  groups: readonly ViewGroup<T>[];
  layout?: ViewLayout;
  /** In place of its layout, a drawing of all it lists: the graph of the delegations. */
  drawing?: ReactNode;
  isLoading: boolean;
  /** What to say when there is nothing to list. */
  empty: ReactNode;
  /** While it is narrowed by its search or its filter: what to say when nothing matches, and the way out of both. */
  narrowed?: { title: string; hint: string; onClear: () => void };
  /** Where an item opens. One that has no page can't be peeked at, as when they all lead out of the app. */
  page?: (item: T) => ViewPage | undefined;
  /** An item's page, for the peek. */
  peek?: (item: T) => ReactNode;
  /** Under a title of its own on the page, whose groups' names come a level lower. */
  isSection?: boolean;
  /** An item in it: a row in a list, a card elsewhere. */
  children: (item: T) => ReactNode;
}

/**
 * The one way the app lists things (glossary, View): in groups, as a list, a
 * board or cards, with the same controls above it. J and K move through it, and
 * Space peeks at an item beside it. What it is narrowed to and how it is
 * shown is its page's to keep in the address (use-view.ts).
 */
export function View<T extends ViewEntry>({
  noun,
  bar,
  items,
  groups,
  layout = "list",
  drawing,
  isLoading,
  empty,
  narrowed,
  page,
  peek,
  isSection,
  children,
}: ViewProps<T>) {
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const fold = (group: string, isFolded: boolean) =>
    setFolded((prev) => {
      const next = new Set(prev);
      if (isFolded) next.add(group);
      else next.delete(group);
      return next;
    });
  // the keys go through what is shown, and a drawing has its own
  const unfolded = (drawing ? [] : groups).filter(
    ({ id }) => layout === "board" || !folded.has(id),
  );
  const order = unfolded.flatMap((group) => group.items.map(({ id }) => id));
  const { content, peeked, peekOrder, canPeek, onPeek, onClose } = usePeek({
    items,
    order,
    href: (item) => page?.(item)?.href,
  });
  const peekedPage = peeked && page?.(peeked);
  const hasNone = groups.every((group) => group.items.length === 0);
  const count = groups.reduce((sum, group) => sum + idsOf(group).length, 0);

  return (
    <div className="space-y-4">
      {bar && <ViewBar noun={noun} {...bar} />}
      {/* what is left of it, for who doesn't see the list change */}
      <p aria-live="polite" className="sr-only">
        {narrowed && !isLoading && `${count} found`}
      </p>
      {/* the focus comes back to it when its place in the list is gone */}
      <div ref={content} tabIndex={-1} className="focus-visible:outline-hidden">
        <ViewPeekContext value={{ peeked: peeked?.id ?? "", onPeek }}>
          {isLoading ? (
            <ViewSkeleton noun={noun} layout={layout} />
          ) : hasNone && narrowed ? (
            <ViewNote title={narrowed.title}>
              <p>{narrowed.hint}</p>
              <Button
                variant="outline"
                className="mt-4"
                onClick={narrowed.onClear}
              >
                Clear the filters
              </Button>
            </ViewNote>
          ) : hasNone ? (
            empty
          ) : drawing ? (
            drawing
          ) : layout === "board" ? (
            <ViewBoard groups={groups}>{children}</ViewBoard>
          ) : (
            <ViewList
              groups={groups}
              folded={folded}
              onFold={fold}
              isCards={layout === "cards"}
              isSection={isSection}
            >
              {children}
            </ViewList>
          )}
        </ViewPeekContext>
      </div>
      <Peek
        peeked={peeked && peekedPage && { item: peeked, ...peekedPage }}
        order={peekOrder}
        all={unfolded.flatMap(idsOf).filter(canPeek)}
        onPeek={onPeek}
        onClose={onClose}
      >
        {(item) => peek?.(item)}
      </Peek>
    </div>
  );
}

export interface ViewNoteProps {
  title: string;
  /** It is there because something failed, which is said to who doesn't see it. */
  isAlert?: boolean;
  children: ReactNode;
}

/** What a view says when it has no item to show. */
export function ViewNote({ title, isAlert, children }: ViewNoteProps) {
  return (
    <div
      role={isAlert ? "alert" : undefined}
      className="rounded-lg border border-dashed border-edge px-6 py-14 text-center"
    >
      <p className="text-lg font-semibold text-contrast">{title}</p>
      <div className="mt-1 text-sm text-muted">{children}</div>
    </div>
  );
}

interface ViewSkeletonProps extends Pick<ViewProps<never>, "noun"> {
  layout: ViewLayout;
}

/** The view's shape while its items are read, in words for who doesn't see it. */
function ViewSkeleton({ noun, layout }: ViewSkeletonProps) {
  return (
    <div role="status" aria-label={`Reading ${noun}`}>
      {layout === "board" ? (
        <div className="flex gap-3 overflow-hidden">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-72 min-w-64 flex-1 rounded-lg" />
          ))}
        </div>
      ) : (
        <div className="space-y-2">
          <Skeleton className="h-10 rounded-md" />
          {layout === "cards" ? (
            <CardGrid>
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <li key={i}>
                  <Skeleton className="h-36 rounded-md" />
                </li>
              ))}
            </CardGrid>
          ) : (
            [0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-9 rounded-md" />
            ))
          )}
        </div>
      )}
    </div>
  );
}
