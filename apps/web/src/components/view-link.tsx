import type { ReactNode } from "react";
import { Link } from "react-router";

import { Item, type ItemProps } from "@waveso/ui/item";

import { cn } from "@/lib/misc";

import { PeekButton } from "./peek-button";
import { viewItem } from "./use-view-keys";
import { useViewOpener } from "./use-view-opener";

export interface ViewLinkProps {
  item: { id: string; title: string };
  /** Its page. */
  href: string;
  variant?: ItemProps["variant"];
  className?: string;
  children: ReactNode;
}

/** An item in a view, a row or a card: all of it a link to its page, and a button to peek at it. */
export function ViewLink({
  item,
  href,
  variant,
  className,
  children,
}: ViewLinkProps) {
  return (
    <li
      {...viewItem(item.id)}
      className="group/view-item @container relative scroll-my-4"
    >
      <Item
        size="xs"
        variant={variant}
        render={<Link to={href} {...useViewOpener(item.id)} />}
        // from the button too, which is over it and not in it
        className={cn(
          className,
          "group-hover/view-item:bg-highlighted aria-[current=true]:bg-highlighted",
        )}
      >
        {children}
      </Item>
      <PeekButton {...item} />
    </li>
  );
}
