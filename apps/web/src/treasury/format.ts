import type { TokenSymbol } from "@intuition-box/core/treasury/safes";

import { LOCALE } from "@/lib/locale";

/**
 * How the Treasury page writes money and dates. The locale and the time zone
 * are fixed, so the server and every browser write the same text and the
 * page hydrates without a mismatch.
 */

const usd = new Intl.NumberFormat(LOCALE, {
  style: "currency",
  currency: "USD",
});

export const formatUsd = (value: number) => usd.format(value);

const wholeUsd = new Intl.NumberFormat(LOCALE, {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});

/** "$3,000": for amounts agreed or averaged, where cents would be noise. */
export const formatUsdWhole = (value: number) => wholeUsd.format(value);

/** "1 payment", "9 payments". */
export const countPayments = (n: number) =>
  `${n} ${n === 1 ? "payment" : "payments"}`;

/** How many decimals of an amount are shown: cents for a stablecoin, more for ETH. */
const SHOWN_DECIMALS: Record<TokenSymbol, number> = {
  ETH: 4,
  USDC: 2,
  USDT: 2,
  DAI: 2,
};

/**
 * An exact amount in token units ("16990.123456") as people read it
 * ("16,990.12"). Cut, never rounded up, and worked on the string so no digit
 * goes through a float.
 */
export function formatTokenAmount(amount: string, token: TokenSymbol): string {
  const [whole, fraction = ""] = amount.split(".");
  const decimals = SHOWN_DECIMALS[token];
  const shown =
    token === "ETH"
      ? fraction.slice(0, decimals).replace(/0+$/, "")
      : fraction.slice(0, decimals).padEnd(decimals, "0");
  const grouped = BigInt(whole).toLocaleString(LOCALE);
  return shown ? `${grouped}.${shown}` : grouped;
}

/** The UTC day of an ISO date, as "2026-11-03". */
export const formatUtcDay = (iso: string) =>
  new Date(iso).toISOString().slice(0, 10);

/** The UTC day of an ISO date in a list, as "Nov 3". */
export const formatUtcShortDay = (iso: string) =>
  new Date(iso).toLocaleDateString(LOCALE, {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });

/** A month, "2026-11", as "November 2026", or "Nov 2026". */
export const formatMonth = (month: string, name: "long" | "short" = "long") =>
  new Date(`${month}-01T00:00:00Z`).toLocaleDateString(LOCALE, {
    month: name,
    year: "numeric",
    timeZone: "UTC",
  });

/** The UTC day and minute of an ISO date, as "2026-11-03 14:05 UTC". */
export function formatUtcMinute(iso: string): string {
  const utc = new Date(iso).toISOString();
  return `${utc.slice(0, 10)} ${utc.slice(11, 16)} UTC`;
}
