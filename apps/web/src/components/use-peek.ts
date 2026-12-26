import { useEffect, useRef, useState } from "react";

import { useRestingParam } from "@/lib/use-resting-param";

import { openerOf, showItem, useViewKeys } from "./use-view-keys";
import type { ViewEntry } from "./view-groups";
import { isSame } from "./view-items";

export interface PeekOptions<T extends ViewEntry> {
  items: readonly T[];
  /** The ones shown, by ID, in their order: J and K go through them. */
  order: readonly string[];
  /** Where an item opens. One that has no page can't be peeked at. */
  href: (item: T) => string | undefined;
}

/**
 * What a list peeks at (glossary, Peek), kept in the address, and the keys
 * that move through both. `content` is the list, whose items carry their ID
 * (`viewItem`); the rest goes to its links and to the `Peek` beside it.
 */
export function usePeek<T extends ViewEntry>({
  items,
  order,
  href,
}: PeekOptions<T>) {
  const content = useRef<HTMLDivElement>(null);
  const [asksFor, onPeek] = useRestingParam("peek");
  const pages = new Map(items.map((item) => [item.id, href(item)]));
  const canPeek = (id: string) => !!pages.get(id);
  const listed = items.find(({ id }) => isSame(id, asksFor) && canPeek(id));
  // it stays until one closes it or asks for another, though a tab, or what one
  // does in it, takes its item off the list
  const [held, setHeld] = useState(listed);
  if (listed && listed !== held) setHeld(listed);
  const peeked =
    listed ?? (held && isSame(held.id, asksFor) ? held : undefined);
  const peekedId = peeked?.id ?? "";
  const peekOrder = order.filter(canPeek);
  useEffect(() => {
    if (peekedId) showItem(content.current, peekedId);
  }, [peekedId]);
  const onClose = () => {
    onPeek("");
    // back where it is in the list, or on the list it has left
    const place = openerOf(content.current, peekedId) ?? content.current;
    place?.focus({ preventScroll: true });
  };
  useViewKeys(content, {
    order,
    peekOrder,
    peeked: peekedId,
    onPeek,
    onClose,
    onOpen: () =>
      document.querySelector<HTMLElement>("[data-peek-page]")?.click(),
  });
  return { content, peeked, peekOrder, canPeek, onPeek, onClose };
}
