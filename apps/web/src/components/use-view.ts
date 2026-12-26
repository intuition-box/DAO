import { useSearchParams } from "react-router";

import { useRestingParam } from "@/lib/use-resting-param";

import type { ViewAddress, ViewParams } from "./view-state";

export interface ViewControls<S extends ViewParams> {
  view: S;
  /** Picking a tab adds to the browser's history, so Back returns to the one before; the rest replaces the entry. */
  change: (change: Partial<S>) => void;
  /** The words searched. They answer each letter and reach the address once the typing rests. */
  q: string;
  search: (q: string) => void;
}

/** The view the page's address asks for, and the ways to change it. */
export function useView<S extends ViewParams>(
  address: ViewAddress<S>,
): ViewControls<S> {
  const [params, setParams] = useSearchParams();
  const [q, search] = useRestingParam("q");
  return {
    view: address.read(params),
    change: (change) =>
      setParams((prev) => address.write(prev, change), {
        replace: address.tab === null || !(address.tab in change),
        preventScrollReset: true,
      }),
    q,
    search,
  };
}
