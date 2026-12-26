import { createContext, use } from "react";

export interface ViewLineInfo {
  id: string;
  /** Where it opens. */
  href?: string;
  /** It leads out of the app, in a new tab. */
  isExternal?: boolean;
}

/** The line around, for the link or the button that opens it. */
export const ViewLineContext = createContext<ViewLineInfo>({ id: "" });

export const useViewLine = () => use(ViewLineContext);
