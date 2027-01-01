import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { daysInWords, formatInstant, timeLeft } from "./quest-dates";

const UTC = { timeZone: "UTC" } as const;
const day = (iso: string) => new Date(`${iso}T00:00:00Z`);

describe("daysInWords", () => {
  it("says the first day's year only when it is another", () => {
    const start = day("2026-12-28");
    expect(daysInWords({ start, end: day("2026-12-31") }, UTC)).toBe(
      "Dec 28 to Dec 31, 2026",
    );
    expect(daysInWords({ start, end: day("2027-01-03") }, UTC)).toBe(
      "Dec 28, 2026 to Jan 3, 2027",
    );
  });

  it("says the one day known", () => {
    expect(daysInWords({ start: day("2026-12-28") }, UTC)).toBe("Dec 28, 2026");
    expect(daysInWords({ end: day("2027-01-03") }, UTC)).toBe("Jan 3, 2027");
  });
});

// the last instant of a quest that ends on December 27 (ADR 0010)
const END = new Date("2026-12-27T23:59:59.999Z");

describe("timeLeft", () => {
  const SECOND = 1000;
  const MINUTE = 60 * SECOND;
  const HOUR = 60 * MINUTE;
  const DAY = 24 * HOUR;
  const left = (ms: number, timeZone?: "UTC") =>
    timeLeft(END, END.getTime() - ms, timeZone);

  it.each([
    [4 * DAY, "4 days left"],
    [3.5 * DAY, "4 days left"],
    [25 * HOUR, "2 days left"],
    [24 * HOUR, "24 hours left"],
    [11 * HOUR, "11 hours left"],
    // never an hour more than there is
    [10.9 * HOUR, "10 hours left"],
    [HOUR, "1 hour left"],
    [59 * MINUTE, "59 minutes left"],
    [30 * SECOND, "1 minute left"],
    [-5 * MINUTE, "0 minutes left"],
  ])("says %i ms before a quest closes as “%s”", (ms, words) => {
    expect(left(ms, "UTC")).toBe(words);
  });

  it("counts the minute that began, since a quest ends just short of midnight", () => {
    const at = (time: string) =>
      timeLeft(END, Date.parse(`2026-12-27T${time}:00Z`), "UTC");
    expect(at("13:00")).toBe("11 hours left");
    expect(at("13:01")).toBe("10 hours left");
    expect(at("23:59")).toBe("1 minute left");
  });

  it("counts only days for a quest that ends on a day, not at an instant", () => {
    expect(left(3.5 * DAY)).toBe("4 days left");
    expect(left(11 * HOUR)).toBe("1 day left");
    expect(left(-5 * MINUTE)).toBe("1 day left");
  });
});

describe("formatInstant", () => {
  const TZ = process.env.TZ;
  beforeAll(() => {
    process.env.TZ = "Asia/Dubai";
  });
  afterAll(() => {
    process.env.TZ = TZ;
  });

  it("names UTC, and leaves the reader's clock to the sentence around it", () => {
    expect(formatInstant(END, "UTC")).toBe("Dec 27, 23:59 UTC");
    expect(formatInstant(END)).toBe("Dec 28, 03:59");
  });

  it("writes midnight as 00:00, which 12:00 AM and 24:00 leave in doubt", () => {
    expect(formatInstant(day("2026-12-24"), "UTC")).toBe("Dec 24, 00:00 UTC");
  });
});
