import { useEffect, useState } from "react";

/** Longer than the indexer usually takes. */
const LATE_MS = 10_000;

export interface StillSyncingProps {
  /** Beside the button it explains, which a list has in the middle. */
  isCentered: boolean;
}

/**
 * Why the form stays closed, for whoever waits longer than usual for what
 * they sent to show. Rendered from the start, it speaks up only then.
 */
export function StillSyncing({ isCentered }: StillSyncingProps) {
  const [isLate, setIsLate] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setIsLate(true), LATE_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <p
      role="status"
      className={`text-sm text-contrast empty:hidden ${isCentered ? "text-center" : ""}`}
    >
      {isLate &&
        "What you sent doesn’t show here yet. You can change it once it does, or reload the page if you cancelled it or sped it up in your wallet."}
    </p>
  );
}
