import { LOCALE } from "./locale";

const DAY = 24 * 60 * 60 * 1000;

/**
 * When a day began, on the reader's clock. "UTC" is for a quest dated by
 * timestamps: its days are UTC's, wherever it is read (ADR 0010).
 */
const midnightOf = (date: Date, timeZone?: "UTC"): number =>
  timeZone === "UTC"
    ? Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())
    : new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

/** How many days later `to` is, as people count them, by the midnights between: from 11 PM to 1 AM is one. */
export const daysBetween = (from: Date, to: Date, timeZone?: "UTC"): number =>
  // rounded, since a day is an hour shorter or longer when the clocks change
  Math.round((midnightOf(to, timeZone) - midnightOf(from, timeZone)) / DAY);

/** How far `to` is from `from`, in words: "tomorrow", "in 12 days", "3 weeks ago". */
export function relativeTime(from: Date, to: Date, timeZone?: "UTC"): string {
  const days = daysBetween(from, to, timeZone);
  const rtf = new Intl.RelativeTimeFormat(LOCALE, { numeric: "auto" });
  const abs = Math.abs(days);
  if (abs >= 60) return rtf.format(Math.round(days / 30), "month");
  if (abs >= 14) return rtf.format(Math.round(days / 7), "week");
  return rtf.format(days, "day");
}

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

/** How long ago something happened, "5 min. ago", "yesterday", and its date once a month has passed. */
export function timeAgo(at: Date, now: number): string {
  const since = now - at.getTime();
  const rtf = new Intl.RelativeTimeFormat(LOCALE, {
    numeric: "auto",
    style: "short",
  });
  if (since < MINUTE) return "just now";
  // rounded down: 59 minutes and a half are not an hour
  if (since < HOUR) return rtf.format(-Math.floor(since / MINUTE), "minute");
  if (since < DAY) return rtf.format(-Math.floor(since / HOUR), "hour");
  if (since < 30 * DAY)
    return rtf.format(-Math.max(1, daysBetween(at, new Date(now))), "day");
  return at.toLocaleDateString(LOCALE, {
    day: "numeric",
    month: "short",
    year:
      at.getFullYear() === new Date(now).getFullYear() ? undefined : "numeric",
  });
}

/** A day as a heading says it, "Today", "Yesterday", "Monday, December 15". */
export function dayName(day: Date, now: number): string {
  const today = new Date(now);
  const isSame = (other: Date) => other.toDateString() === day.toDateString();
  if (isSame(today)) return "Today";
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (isSame(yesterday)) return "Yesterday";
  return day.toLocaleDateString(LOCALE, {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: day.getFullYear() === today.getFullYear() ? undefined : "numeric",
  });
}
