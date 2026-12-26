export interface PartBarProps {
  /** How much of the whole it is, 0 to 100. */
  percent: number;
  /** What the rest of the bar is: the stakes AGAINST, or nothing. */
  rest?: "against" | "nothing";
}

/** A part of a whole as a bar, in the space of a line. Decorative: the words beside it say how much. */
export function PartBar({ percent, rest = "nothing" }: PartBarProps) {
  return (
    <span
      aria-hidden
      className={`flex h-1.5 w-8 shrink-0 overflow-hidden rounded-full @2xl:w-12 ${rest === "against" ? "bg-warning" : "bg-secondary"}`}
    >
      <span
        className="bg-primary"
        // computed at runtime, so an inline style (CLAUDE.md)
        style={{ width: `${percent}%` }}
      />
    </span>
  );
}
