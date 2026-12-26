import { CalendarDays } from "lucide-react";

/** What stands before a time a view groups by, a day or a few. Decorative, since its name stands beside it. */
export function CalendarIcon() {
  return <CalendarDays aria-hidden className="size-4 shrink-0 text-muted" />;
}
