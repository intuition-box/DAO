import type { QuestDates } from "@intuition-box/core/dao/activity";

import { LOCALE } from "@/lib/locale";

interface DayStyle {
  /** "UTC" when the dates are timestamps: they are read as UTC days (ADR 0010). */
  timeZone?: "UTC";
  /** Names the day of the week too, "Sat, Dec 26, 2026". */
  weekday?: "short";
}

const formatDay = (date: Date, style: DayStyle = {}): string =>
  date.toLocaleDateString(LOCALE, {
    day: "numeric",
    month: "short",
    year: "numeric",
    ...style,
  });

/** One of a quest's days in a sentence, "December 27", for a date that is near. */
export const nearDay = (date: Date, style: DayStyle = {}): string =>
  date.toLocaleDateString(LOCALE, {
    day: "numeric",
    month: "long",
    ...style,
  });

/** A quest's first and last day, "Dec 19" and "Dec 26, 2026": the first one's year only when it is another. */
export function formatDays(
  start: Date,
  end: Date,
  style: DayStyle = {},
): { first: string; last: string } {
  const yearOf = (date: Date) =>
    date.toLocaleDateString(LOCALE, {
      year: "numeric",
      timeZone: style.timeZone,
    });
  return {
    first:
      yearOf(start) === yearOf(end)
        ? start.toLocaleDateString(LOCALE, {
            day: "numeric",
            month: "short",
            ...style,
          })
        : formatDay(start, style),
    last: formatDay(end, style),
  };
}

/** The minute a quest closes, "Dec 27, 23:59 UTC". */
export const formatEnd = (end: Date, style: DayStyle = {}): string =>
  end.toLocaleString(LOCALE, {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZoneName: "short",
    ...style,
  });

/** The same in a sentence, "Dec 19 to Dec 26, 2026", or the one day known. */
export function daysInWords(
  { start, end }: QuestDates,
  style: DayStyle = {},
): string {
  if (start && end) {
    const { first, last } = formatDays(start, end, style);
    return `${first} to ${last}`;
  }
  const only = start ?? end;
  return only ? formatDay(only, style) : "";
}
