import type { Attribute } from "@intuition-box/core/delegation/atlas-signals";
import { Badge } from "@waveso/ui/badge";

import { cn } from "@/lib/misc";

export interface AttributeBadgeProps {
  attribute: Attribute;
  className?: string;
}

/**
 * A skill or a tool someone is said to have, where they are listed. One that
 * others oppose says how many do, or it would read as praise. Who endorses it
 * is on their page.
 */
export function AttributeBadge({
  attribute: { label, against },
  className,
}: AttributeBadgeProps) {
  const opposers = against.accounts.length;
  return (
    <Badge variant="outline" className={cn("max-w-full", className)}>
      <span className="truncate">{label}</span>
      {opposers > 0 && (
        <span className="text-warning tabular-nums">
          <span aria-hidden>−{opposers}</span>
          <span className="sr-only">, opposed by {opposers}</span>
        </span>
      )}
    </Badge>
  );
}
