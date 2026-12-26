import { createContext, use } from "react";

export interface ViewPeeking {
  /** The one in the peek, by ID; empty while it is closed. */
  peeked: string;
  /** Empty, it closes. */
  onPeek: (id: string) => void;
}

/** The peek of the view around, for its rows and cards. */
export const ViewPeekContext = createContext<ViewPeeking | null>(null);

/** Null out of a view, where nothing peeks. */
export const useViewPeek = () => use(ViewPeekContext);
