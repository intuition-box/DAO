import { useEffect, useRef, useState, type RefObject } from "react";

import { useHydrated } from "./use-hydrated";

/** How far below the screen the end of a list is when more of it is shown. */
const MARGIN = "600px";

/**
 * How many items of a long list to show: a page of them, and another each time
 * its end comes near the screen, so that a letter typed in its search answers
 * at once. `least` is how many it can't do with fewer than, whose page is
 * whole. `end` goes on what stands after the list while there are more.
 */
export function useMore(
  count: number,
  page: number,
  least = 0,
): {
  shown: number;
  end: RefObject<HTMLDivElement | null>;
  restart: () => void;
} {
  const [limit, setLimit] = useState(page);
  const end = useRef<HTMLDivElement>(null);
  // a browser that can't tell shows everything
  const isWhole = useHydrated() && typeof IntersectionObserver === "undefined";
  const shown = isWhole
    ? count
    : Math.min(Math.max(limit, Math.ceil(least / page) * page), count);
  useEffect(() => {
    if (shown >= count || !end.current) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting))
          setLimit(shown + page);
      },
      { rootMargin: `${MARGIN} 0px` },
    );
    observer.observe(end.current);
    return () => observer.disconnect();
    // observed again after each page, so a list still short of the screen keeps filling
  }, [shown, count, page]);
  return { shown, end, restart: () => setLimit(page) };
}
