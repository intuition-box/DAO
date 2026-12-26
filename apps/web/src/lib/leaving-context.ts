import { createContext, use, type RefObject } from "react";

/**
 * Whether the page one asked for is on its way. Until it comes the page before
 * stays in use, and a change of the address there would call the next one off,
 * as if one had chosen to stay.
 */
export const LeavingContext = createContext<RefObject<boolean>>({
  current: false,
});

/** Read when it matters, and not on each render, which nothing waits for. */
export const useIsLeaving = () => use(LeavingContext);
