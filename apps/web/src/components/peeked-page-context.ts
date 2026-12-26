import { createContext, use } from "react";

/**
 * Told the address of the page a peek shows, wherever the list it is beside,
 * and nothing as it closes: what one has seen there is seen (glossary, Peek).
 */
export const PeekedPageContext = createContext<(href: string) => void>(
  () => {},
);

export const usePeekedPage = () => use(PeekedPageContext);
