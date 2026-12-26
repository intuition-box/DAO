import type { ReactNode } from "react";

export interface CardGridProps {
  /** Closer together, in the column of a board. */
  isTight?: boolean;
  /** The cards, a `li` each. */
  children: ReactNode;
}

/** Cards side by side, as many as the column has room for, those of a line as tall as the tallest. */
export function CardGrid({ isTight = false, children }: CardGridProps) {
  return (
    <ul
      className={`grid @xl:grid-cols-2 @5xl:grid-cols-3 ${isTight ? "gap-2" : "gap-3"}`}
    >
      {children}
    </ul>
  );
}
