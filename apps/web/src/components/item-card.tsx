import type { ReactNode } from "react";

import { Badge } from "@waveso/ui/badge";
import {
  ItemContent,
  ItemDescription,
  ItemFooter,
  ItemHeader,
} from "@waveso/ui/item";

import { cn } from "@/lib/misc";

import type { RowItem } from "./item-row";
import { ViewLink } from "./view-link";
import { PickBox, ViewPick, type Pressing } from "./view-pick";

export interface CardContent {
  item: RowItem;
  /** What stands before its title, a person's face. */
  media?: ReactNode;
  /** What tells it from another of the same name, under its title: a person's address. */
  subtitle?: string;
  /** Its own picture; without one the card starts with the title. */
  cover?: string;
  /** What there is to say of it, in place of its description. */
  body?: ReactNode;
  /** What is shown of it at its foot. */
  children: ReactNode;
}

export type ItemCardProps = CardContent & Pressing;

/** An item of a view as a card, on a board or among cards. */
export function ItemCard({
  item,
  href,
  pick,
  media,
  subtitle,
  cover,
  body,
  children,
}: ItemCardProps) {
  const frame = {
    item,
    variant: "outline",
    // as tall as the ones beside it, with its foot at the bottom
    className: "h-full flex-col flex-nowrap items-stretch bg-surface",
  } as const;
  const content = (
    <>
      {cover && (
        <ItemHeader className="basis-auto">
          <img
            src={cover}
            alt=""
            loading="lazy"
            className="aspect-video w-full rounded-sm object-cover"
          />
        </ItemHeader>
      )}
      <ItemContent className="gap-1">
        <span
          className={cn(
            "flex items-center gap-2 leading-snug font-medium text-contrast",
            // clear of the button that peeks, which stays there on a touch screen
            pick && "pr-7",
          )}
        >
          {pick && <PickBox title={item.title} {...pick} />}
          {media}
          {/* a name may be one long word, or an address */}
          <span className="min-w-0 wrap-anywhere">
            <span className="flex flex-wrap items-center gap-x-2">
              <span className={item.isTitleData ? "font-mono" : undefined}>
                {item.title}
              </span>
              {item.tag && <Badge variant="outline">{item.tag}</Badge>}
            </span>
            {subtitle && (
              <span className="block font-mono text-xs font-normal text-muted">
                {subtitle}
              </span>
            )}
          </span>
        </span>
        {body ??
          (item.description && (
            <ItemDescription>{item.description}</ItemDescription>
          ))}
      </ItemContent>
      <ItemFooter className="basis-auto flex-wrap justify-start gap-x-3 gap-y-1 text-xs text-muted">
        {children}
      </ItemFooter>
    </>
  );
  return pick ? (
    <ViewPick {...frame} isPicked={pick.isPicked}>
      {content}
    </ViewPick>
  ) : (
    <ViewLink {...frame} href={href}>
      {content}
    </ViewLink>
  );
}
