import { afterEach, describe, expect, it } from "vitest";

import { dayName, relativeTime, timeAgo } from "./relative-time";

const NOW = new Date(2026, 11, 23, 15, 0).getTime();
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const ago = (ms: number) => timeAgo(new Date(NOW - ms), NOW);

describe("timeAgo", () => {
  it.each([
    [0, "just now"],
    [59 * SECOND, "just now"],
    [MINUTE, "1 min. ago"],
    // never "60 min. ago"
    [59.7 * MINUTE, "59 min. ago"],
    [HOUR, "1 hr. ago"],
    [23.9 * HOUR, "23 hr. ago"],
    [DAY, "yesterday"],
    // on the 21st at 11 PM: two midnights ago
    [40 * HOUR, "2 days ago"],
    [29 * DAY, "29 days ago"],
  ])("says %i ms as “%s”", (ms, words) => {
    expect(ago(ms)).toBe(words);
  });

  it("gives the date once a month has passed, with its year when it is another", () => {
    expect(ago(40 * DAY)).toBe("Nov 13");
    expect(ago(400 * DAY)).toBe("Nov 18, 2025");
  });

  it("doesn't speak of the future when a clock runs behind the chain's", () => {
    expect(ago(-5 * SECOND)).toBe("just now");
  });
});

describe("relativeTime", () => {
  const day = (date: number, hour: number, minute = 0) =>
    new Date(2026, 11, date, hour, minute);

  it.each([
    ["the morning of a quest's last day", day(27, 9), day(27, 23, 59), "today"],
    ["the evening before it opens", day(20, 20), day(21, 0), "tomorrow"],
    ["the morning after it ended", day(28, 8), day(27, 23, 59), "yesterday"],
    ["a week ahead", day(20, 9), day(27, 23, 59), "in 7 days"],
    ["three weeks later", day(24, 9), day(3, 9), "3 weeks ago"],
  ])("counts the midnights from %s", (_when, from, to, words) => {
    expect(relativeTime(from, to)).toBe(words);
  });

  it("says as many days as an activity's line does", () => {
    const end = day(13, 23, 59);
    expect(relativeTime(new Date(NOW), end)).toBe("10 days ago");
    expect(timeAgo(end, NOW)).toBe("10 days ago");
  });
});

describe("relativeTime, in a quest's UTC days (ADR 0010)", () => {
  const TZ = process.env.TZ;
  afterEach(() => {
    // assigning undefined would leave the next tests in UTC
    if (TZ === undefined) delete process.env.TZ;
    else process.env.TZ = TZ;
  });

  const START = new Date("2026-12-28T00:00:00Z");
  const END = new Date("2027-01-03T23:59:59.999Z");

  it.each([
    ["Europe/Paris", "2027-01-03T12:00:00Z", END, "today"],
    ["Europe/Paris", "2027-01-04T12:00:00Z", END, "yesterday"],
    ["America/New_York", "2026-12-27T15:00:00Z", START, "tomorrow"],
  ])("counts UTC's midnights in %s, at %s", (zone, now, to, words) => {
    process.env.TZ = zone;
    expect(relativeTime(new Date(now), to, "UTC")).toBe(words);
  });

  it("counts the reader's own midnights without a zone", () => {
    process.env.TZ = "Europe/Paris";
    const noon = new Date("2027-01-03T12:00:00Z");
    // it is 00:59 on January 4 there
    expect(relativeTime(noon, END)).toBe("tomorrow");
  });
});

describe("dayName", () => {
  it.each([
    [new Date(2026, 11, 23, 0, 1), "Today"],
    [new Date(2026, 11, 22, 23, 59), "Yesterday"],
    [new Date(2026, 11, 21, 12), "Monday, December 21"],
    [new Date(2025, 11, 23, 12), "Tuesday, December 23, 2025"],
  ])("names %s “%s”", (day, name) => {
    expect(dayName(day, NOW)).toBe(name);
  });

  it("knows yesterday across a month and a year", () => {
    const newYear = new Date(2027, 0, 1, 8).getTime();
    expect(dayName(new Date(2026, 11, 31, 20), newYear)).toBe("Yesterday");
  });
});
