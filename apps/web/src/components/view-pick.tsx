import type { MouseEvent, ReactNode } from "react";

import { Checkbox } from "@waveso/ui/checkbox";
import { Item, type ItemProps } from "@waveso/ui/item";

import { cn } from "@/lib/misc";

import { PeekButton } from "./peek-button";
import { VIEW_OPENER, viewItem } from "./use-view-keys";
import { useViewPeek } from "./view-peek-context";

/** Whether an item is picked among the others, and the way to pick it or leave it. */
export interface PickState {
  isPicked: boolean;
  onPick: () => void;
}

export interface ViewPickProps {
  item: { id: string; title: string };
  isPicked: boolean;
  variant?: ItemProps["variant"];
  className?: string;
  /** What it says of itself, its `PickBox` first. */
  children: ReactNode;
}

/** An item in a view that one picks: pressing it anywhere ticks its box, and a button peeks at it. */
export function ViewPick({
  item,
  isPicked,
  variant,
  className,
  children,
}: ViewPickProps) {
  const peek = useViewPeek();
  /** ⌥ (Alt) and a click peek, as on every list, and pick nobody. */
  const handleClick = (e: MouseEvent) => {
    if (!peek || !e.altKey) return;
    e.preventDefault();
    e.stopPropagation();
    peek.onPeek(item.id);
  };
  return (
    <li
      {...viewItem(item.id)}
      className="group/view-item @container relative scroll-my-4"
    >
      <Item
        size="xs"
        variant={variant}
        onClickCapture={handleClick}
        // its text is what the item says of itself, which the rule can't see
        // oxlint-disable-next-line jsx-a11y/label-has-associated-control
        render={<label />}
        className={cn(
          className,
          "cursor-clickable group-hover/view-item:bg-highlighted has-[[data-view-opener]:focus-visible]:ring-3 has-[[data-view-opener]:focus-visible]:ring-focus/50",
          isPicked && "border-primary/60 bg-primary/5",
          peek?.peeked === item.id && "bg-highlighted",
        )}
      >
        {children}
      </Item>
      <PeekButton {...item} isOnTouch />
    </li>
  );
}

export interface PickBoxProps extends PickState {
  /** What it picks, by its name. */
  title: string;
}

/** The box of an item one picks, before its face. The keys of the view land on it. */
export function PickBox({ title, isPicked, onPick }: PickBoxProps) {
  return (
    <Checkbox
      {...VIEW_OPENER}
      aria-label={title}
      checked={isPicked}
      onCheckedChange={onPick}
      className="size-5"
    />
  );
}

/** What pressing an item does: it opens its page, or it is picked. */
export type Pressing =
  | { href: string; pick?: undefined }
  | { href?: undefined; pick: PickState };
