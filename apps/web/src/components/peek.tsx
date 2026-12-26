import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { Button } from "@waveso/ui/button";
import { Kbd } from "@waveso/ui/kbd";
import { Tooltip, TooltipContent, TooltipTrigger } from "@waveso/ui/tooltip";
import { ChevronDown, ChevronUp, X, type LucideIcon } from "lucide-react";

import { useHydrated } from "@/lib/use-hydrated";
import { useRested } from "@/lib/use-rested";

import { ButtonLink } from "./button-link";
import { PeekContext } from "./peek-context";
import { usePeekedPage } from "./peeked-page-context";
import { PEEK_PAGE, PEEK_PANEL, stepFrom } from "./use-view-keys";
import type { ViewEntry } from "./view-groups";

/** How long J or K rest before the panel follows: held down, they don't read every item on the way. */
const REST_MS = 150;

export interface PeekedItem<T extends ViewEntry> {
  item: T;
  title: string;
  /** Its page. */
  href: string;
}

export interface PeekProps<T extends ViewEntry> {
  /** What is in it; nothing while it is closed. */
  peeked?: PeekedItem<T>;
  /** The items its view shows, by ID, in their order: the arrows go through them. */
  order: readonly string[];
  /** The same with the ones it doesn't show yet, to say where an item stands. */
  all: readonly string[];
  onPeek: (id: string) => void;
  onClose: () => void;
  /** What it shows of an item: its page. */
  children: (item: T) => ReactNode;
}

/**
 * A quick look at an item (glossary, Peek): its page in a panel over the end
 * of its view, which stays in use beside it. The panel takes the focus, so
 * the arrows scroll it and Tab enters it. J, K and the other keys are the
 * view's (use-view-keys.ts).
 */
export function Peek<T extends ViewEntry>({
  peeked,
  order,
  all,
  onPeek,
  onClose,
  children,
}: PeekProps<T>) {
  const isHydrated = useHydrated();
  const panel = useRef<HTMLElement>(null);
  // closed, it keeps what it had: it leaves with it, and an amount typed there waits
  const [latest, setLatest] = useState(peeked);
  if (peeked && peeked !== latest) setLatest(peeked);
  const shownId = useRested(latest?.item.id, REST_MS);
  // under that ID: the one before, while a held key goes on
  const [shown, setShown] = useState(latest);
  if (latest && latest.item.id === shownId && latest !== shown)
    setShown(latest);
  const id = peeked?.item.id;

  useEffect(() => {
    if (!id || panel.current?.contains(document.activeElement)) return;
    panel.current?.focus({ preventScroll: true });
    // what had the focus may have left with the item before
  }, [id, shownId]);
  useEffect(() => {
    if (panel.current) panel.current.scrollTop = 0;
  }, [shownId]);

  const tellPage = usePeekedPage();
  const seen = id && shown ? shown.href : "";
  useEffect(() => {
    tellPage(seen);
    return () => tellPage("");
  }, [tellPage, seen]);

  if (!isHydrated || !latest || !shownId || !shown) return null;
  const at = all.indexOf(latest.item.id);
  const previous = stepFrom(order, latest.item.id, -1);
  const next = stepFrom(order, latest.item.id, 1);
  return createPortal(
    <aside
      {...PEEK_PANEL}
      ref={panel}
      tabIndex={-1}
      hidden={!peeked}
      aria-label={latest.title}
      className="fixed inset-0 z-40 scrollbar-thin overflow-y-auto overscroll-contain bg-foundation transition-[opacity,translate,display] transition-discrete duration-(--duration-lg) ease-(--ease) focus-visible:outline-hidden sm:inset-y-2 sm:right-2 sm:left-auto sm:w-[clamp(22rem,45vw,32rem)] sm:rounded-lg sm:border sm:border-edge sm:shadow-lg starting:translate-x-(--offset-lg) starting:opacity-0 [&[hidden]]:translate-x-(--offset-lg) [&[hidden]]:opacity-0"
    >
      {/* over what floats in the page under it, a row being dragged or the vote's button */}
      <div className="sticky top-0 z-40 flex items-center gap-1 border-b border-line bg-foundation p-2">
        <PeekButton
          label="Previous"
          shortcut="K"
          icon={ChevronUp}
          isDisabled={!previous}
          onClick={() => previous && onPeek(previous)}
        />
        <PeekButton
          label="Next"
          shortcut="J"
          icon={ChevronDown}
          isDisabled={!next}
          onClick={() => next && onPeek(next)}
        />
        {at !== -1 && (
          // a move is said by the name of what it shows
          <p
            aria-live="polite"
            className="ml-1 text-sm text-muted tabular-nums"
          >
            <span className="sr-only">{latest.title}, </span>
            {at + 1} of {all.length}
          </p>
        )}
        <ButtonLink
          {...PEEK_PAGE}
          to={latest.href}
          variant="ghost"
          size="sm"
          className="ml-auto"
        >
          Open the page
        </ButtonLink>
        <PeekButton label="Close" shortcut="Esc" icon={X} onClick={onClose} />
      </div>
      {/* what is inside lays out by the panel's width, as on a page of its own */}
      <div key={shownId} className="@container p-5">
        <PeekContext value>{children(shown.item)}</PeekContext>
      </div>
    </aside>,
    document.body,
  );
}

interface PeekButtonProps {
  label: string;
  shortcut: string;
  icon: LucideIcon;
  isDisabled?: boolean;
  onClick: () => void;
}

function PeekButton({
  label,
  shortcut,
  icon: Icon,
  isDisabled,
  onClick,
}: PeekButtonProps) {
  return (
    <Tooltip>
      <TooltipTrigger>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={label}
          disabled={isDisabled}
          onClick={onClick}
        >
          <Icon aria-hidden />
        </Button>
      </TooltipTrigger>
      <TooltipContent>
        {label} <Kbd>{shortcut}</Kbd>
      </TooltipContent>
    </Tooltip>
  );
}
