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

/** One of a quest's instants, "Dec 27, 23:59 UTC", or "Dec 28, 03:59" on the reader's clock. */
export const formatInstant = (
  date: Date,
  timeZone?: DayStyle["timeZone"],
): string =>
  date.toLocaleString(LOCALE, {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone,
    timeZoneName: timeZone && "short",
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

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const inWords = (value: number, unit: "day" | "hour" | "minute"): string =>
  new Intl.NumberFormat(LOCALE, {
    style: "unit",
    unit,
    unitDisplay: "long",
  }).format(value);

/**
 * How long a live quest stays open: "4 days left", and in its last 24 hours
 * "11 hours left", then "59 minutes left". The first quests end on a day, not
 * at an instant (ADR 0010), so theirs is counted in days to the end.
 */
export function timeLeft(
  end: Date,
  now: number,
  timeZone?: DayStyle["timeZone"],
): string {
  // the minute that began counts: a quest ends a millisecond short of a whole one
  const left = Math.max(0, Math.ceil((end.getTime() - now) / MINUTE)) * MINUTE;
  if (timeZone !== "UTC" || left > DAY)
    return `${inWords(Math.max(1, Math.ceil(left / DAY)), "day")} left`;
  // rounded down, so nobody counts on time that isn't there
  return left >= HOUR
    ? `${inWords(Math.floor(left / HOUR), "hour")} left`
    : `${inWords(left / MINUTE, "minute")} left`;
}
