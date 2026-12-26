import type { ReactNode } from "react";
import { Link } from "react-router";

import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@waveso/ui/collapsible";
import { Item, ItemContent, ItemMedia } from "@waveso/ui/item";
import { ChevronDown, type LucideIcon } from "lucide-react";

import { cn } from "@/lib/misc";

import { PeekButton } from "./peek-button";
import { ROW_DATE } from "./row-date";
import { RowEnd } from "./row-end";
import { VIEW_OPENER, viewItem } from "./use-view-keys";
import { useViewOpener } from "./use-view-opener";
import { useViewLine, ViewLineContext } from "./view-line-context";

export interface ViewLineProps {
  id: string;
  /**
   * What it opens, by its page and its name. None when it is about several
   * things, or about the page it is on. Out of the app, there is no peek.
   */
  opens?: { href: string; title: string; isExternal?: boolean };
  /** What stands before its words, a face or an icon. */
  media: ReactNode;
  /** Its words. What it opens is a `LineLink` among them, what it unfolds a `LineToggle`. */
  children: ReactNode;
  /** What ends it: how much, when. */
  end?: ReactNode;
  /** Under its words, what one can do about it. */
  foot?: ReactNode;
  /** What its toggle unfolds, as `LineDetail`s. */
  detail?: ReactNode;
  /** It just came in. */
  isNew?: boolean;
}

/**
 * A row of a view that says something in a sentence, with links of its own:
 * who, what, when. One of them opens the line and covers all of it, and the
 * others stay over it.
 */
export function ViewLine({
  id,
  opens,
  media,
  children,
  end,
  foot,
  detail,
  isNew = false,
}: ViewLineProps) {
  return (
    <ViewLineContext value={{ id, ...opens }}>
      <Collapsible
        render={<li {...viewItem(id)} />}
        className="group/view-item @container relative isolate scroll-my-4"
      >
        <Item
          size="xs"
          className={cn(
            "duration-(--duration-lg) [&_:is(a,button):not([data-view-opener])]:relative [&_:is(a,button):not([data-view-opener])]:z-1",
            "group-has-data-view-opener/view-item:group-hover/view-item:bg-highlighted has-aria-[current=true]:bg-highlighted",
            isNew && "bg-primary/10",
          )}
        >
          <ItemMedia className="size-5 self-start">{media}</ItemMedia>
          <ItemContent>
            <p className="leading-5 wrap-break-word text-muted">{children}</p>
          </ItemContent>
          {end && <RowEnd isTop>{end}</RowEnd>}
          {foot && (
            <div className="relative z-1 basis-full pl-7.5 empty:hidden">
              {foot}
            </div>
          )}
          {detail && (
            <CollapsibleContent className="relative z-1 basis-full pl-7.5">
              <ul className="space-y-1 border-l border-edge pl-3 text-muted">
                {detail}
              </ul>
            </CollapsibleContent>
          )}
        </Item>
        {opens && !opens.isExternal && (
          <PeekButton id={id} title={opens.title} />
        )}
      </Collapsible>
    </ViewLineContext>
  );
}

/** Over the whole line, and so is its ring: the words alone would leave most of it dead. */
const COVERS =
  "after:absolute after:inset-0 after:rounded-md focus-visible:outline-hidden focus-visible:after:ring-3 focus-visible:after:ring-focus/50";

export interface LineNameProps {
  children: ReactNode;
}

export interface LineLinkProps extends LineNameProps {
  /** What more there is to say of where it leads, as one points at the line. */
  title?: string;
}

/** What a line opens, by its name in the sentence. On its own page it is a name like another. */
export function LineLink({ title, children }: LineLinkProps) {
  const { id, href, isExternal } = useViewLine();
  const opener = useViewOpener(id);
  if (!href) return <LineName>{children}</LineName>;
  const look = `font-medium text-contrast ${COVERS}`;
  return isExternal ? (
    <a
      href={href}
      title={title}
      target="_blank"
      rel="noreferrer"
      {...VIEW_OPENER}
      className={look}
    >
      {children}
    </a>
  ) : (
    <Link to={href} title={title} {...opener} className={look}>
      {children}
    </Link>
  );
}

/** Something a line names that leads nowhere. */
export function LineName({ children }: LineNameProps) {
  return <span className="font-medium text-contrast">{children}</span>;
}

/** The count a line unfolds, "3 quests". When it opens nothing else, pressing it anywhere does it. */
export function LineToggle({ children }: LineNameProps) {
  const { href } = useViewLine();
  return (
    <CollapsibleTrigger
      {...(href ? undefined : VIEW_OPENER)}
      className={cn(
        // its height is a finger's, the line's stays the text's
        "group/toggle -my-1 inline-flex items-center gap-0.5 rounded-sm py-1 font-medium text-contrast",
        href
          ? "underline-offset-4 hover:underline focus-visible:ring-3 focus-visible:ring-focus/50 focus-visible:outline-hidden"
          : COVERS,
      )}
    >
      {children}
      <ChevronDown
        aria-hidden
        className="size-3.5 text-muted transition-transform duration-(--duration-sm) group-data-panel-open/toggle:rotate-180"
      />
    </CollapsibleTrigger>
  );
}

export interface LineTimeProps {
  at: string;
  /** Where it leads, or the line does: out of the app, or to another of its pages. None when it leads nowhere. */
  arrow?: LucideIcon;
  /** When it was, in words. */
  children: ReactNode;
}

/**
 * When a line was. On a wide page, while one points at the line, an arrow
 * stands in its place and says that it leads somewhere, beside the button that
 * peeks.
 */
export function LineTime({ at, arrow: Arrow, children }: LineTimeProps) {
  return (
    <>
      <time
        {...ROW_DATE}
        dateTime={at}
        className={cn(
          "whitespace-nowrap tabular-nums",
          Arrow && "@2xl:group-hover/view-item:sr-only",
        )}
      >
        {children}
      </time>
      {Arrow && (
        <Arrow
          aria-hidden
          className="hidden size-4 @2xl:group-hover/view-item:inline @2xl:group-has-data-view-peek/view-item:mr-7"
        />
      )}
    </>
  );
}

export interface LineDetailProps {
  children: ReactNode;
  /** How much of the line's amount it is. */
  end?: ReactNode;
}

/** One of the things a line unfolds onto. What ends it stands under what ends the line, beside its time. */
export function LineDetail({ children, end }: LineDetailProps) {
  return (
    <li className="flex items-baseline justify-between gap-x-3">
      <span className="min-w-0 wrap-break-word">{children}</span>
      {end && <span className="shrink-0 text-xs @2xl:mr-20">{end}</span>}
    </li>
  );
}
