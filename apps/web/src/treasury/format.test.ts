import { describe, expect, it } from "vitest";

import {
  formatMonth,
  formatTokenAmount,
  formatUsd,
  formatUtcDay,
  formatUtcMinute,
  formatUtcShortDay,
} from "./format";

describe("how the Treasury page writes money and dates", () => {
  it("writes USD with cents", () => {
    expect(formatUsd(24318.4)).toBe("$24,318.40");
    expect(formatUsd(0)).toBe("$0.00");
  });

  it("writes a stablecoin amount to the cent, cut and never rounded up", () => {
    expect(formatTokenAmount("16990.129999", "USDT")).toBe("16,990.12");
    expect(formatTokenAmount("1947", "USDC")).toBe("1,947.00");
    expect(formatTokenAmount("1234567.5", "DAI")).toBe("1,234,567.50");
  });

  it("writes ETH to four decimals at most, with no trailing zeros", () => {
    expect(formatTokenAmount("1.5", "ETH")).toBe("1.5");
    expect(formatTokenAmount("0.123456789", "ETH")).toBe("0.1234");
    expect(formatTokenAmount("12", "ETH")).toBe("12");
  });

  it("keeps every digit of an amount too large for a float", () => {
    expect(formatTokenAmount("9007199254740993.99", "USDC")).toBe(
      "9,007,199,254,740,993.99",
    );
  });

  it("writes dates in UTC, whatever the offset of the date it is given", () => {
    expect(formatUtcDay("2026-11-30T23:30:00-05:00")).toBe("2026-12-01");
    expect(formatUtcMinute("2026-12-12T14:05:09.000Z")).toBe(
      "2026-12-12 14:05 UTC",
    );
    expect(formatUtcShortDay("2026-11-30T23:30:00-05:00")).toBe("Dec 1");
  });

  it("names a month, wherever it is read", () => {
    expect(formatMonth("2026-01")).toBe("January 2026");
    expect(formatMonth("2026-12", "short")).toBe("Dec 2026");
  });
});
