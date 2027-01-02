import { useEffect, type RefObject } from "react";
import { useLocation } from "react-router";

import { holdInSight } from "./hold-in-sight";

/** The visits on which the reader moved, by their key: coming back to one is the router's, which remembers where they were. */
const movedOn = new Set<string>();

/**
 * Brings the section the address names into sight, and keeps it there while
 * what stands above it loads and grows, until the reader moves. The router
 * looks for it once, before the page has it.
 *
 * The section also takes the focus (ADR 0214), so the next Tab goes on from
 * it: one the Tab key does not reach takes it from a script only, its
 * tabindex set to -1. The focus scrolls nothing, the hold does, and moves
 * after the current task, so a menu or a dialog the link closes cannot take
 * it back: one that unmounts at once gives it back to its button first, one
 * that unmounts after its animation finds it moved.
 */
export function useArrival(content: RefObject<HTMLElement | null>) {
  // a new key with each press of a link, to the same section too
  const { hash, key } = useLocation();
  useEffect(() => {
    if (!hash || movedOn.has(key) || !content.current) return;
    const target = document.getElementById(hash.slice(1));
    if (!target) return;
    if (target.tabIndex < 0 && !target.hasAttribute("tabindex"))
      target.tabIndex = -1;
    const focusing = window.setTimeout(() =>
      target.focus({ preventScroll: true }),
    );
    const release = holdInSight(
      content.current,
      () => target.scrollIntoView(),
      () => movedOn.add(key),
    );
    return () => {
      window.clearTimeout(focusing);
      release();
    };
  }, [hash, key, content]);
}
