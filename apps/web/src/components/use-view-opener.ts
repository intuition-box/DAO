import type { MouseEvent } from "react";

import { VIEW_OPENER } from "./use-view-keys";
import { useViewPeek } from "./view-peek-context";

/**
 * What the link of a row takes to open it: a click goes to its page, or moves
 * the peek there while it is open, and a second one goes to the page. ⌥ (Alt)
 * and a click peek from anywhere.
 */
export function useViewOpener(id: string) {
  const peek = useViewPeek();
  const isPeeked = peek?.peeked === id;
  return {
    ...VIEW_OPENER,
    "aria-current": isPeeked ? ("true" as const) : undefined,
    onClick: (e: MouseEvent) => {
      // a new tab, or a new window
      if (!peek || e.metaKey || e.ctrlKey || e.shiftKey) return;
      if (!e.altKey && (!peek.peeked || isPeeked)) return;
      e.preventDefault();
      peek.onPeek(id);
    },
  };
}
