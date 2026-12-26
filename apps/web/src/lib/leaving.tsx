import { useLayoutEffect, useRef, type ReactNode } from "react";
import { useNavigation } from "react-router";

import { LeavingContext } from "./leaving-context";

export interface LeavingProps {
  children: ReactNode;
}

/** Tells the app under it when a page one asked for is on its way (`useIsLeaving`). */
export function Leaving({ children }: LeavingProps) {
  const isLeaving = useRef(false);
  const { state } = useNavigation();
  useLayoutEffect(() => {
    isLeaving.current = state !== "idle";
  }, [state]);
  return <LeavingContext value={isLeaving}>{children}</LeavingContext>;
}
