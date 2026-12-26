import type { Support } from "@intuition-box/core/dao/support";
import { NoValue } from "@intuition-box/ui/no-value";
import { Skeleton } from "@waveso/ui/skeleton";
import { formatEther } from "viem";

import { LOCALE } from "@/lib/locale";

import { fmtTrust } from "./amount";

export interface SupportBarProps {
  /** Undefined while the stakes are read, null when they can't be. */
  support?: Support | null;
}

/** Three figures are enough to compare a list, and the unit is the same all down it. */
const short = (wei: bigint) =>
  Number(formatEther(wei)).toLocaleString(LOCALE, {
    notation: "compact",
    maximumSignificantDigits: 3,
  });

/** The sides that hold something, "0.189 FOR, 0.0196 AGAINST", each kept on one line. */
const sidesOf = (
  { for: pro, against }: Support,
  amount: (wei: bigint) => string,
) =>
  [
    pro > 0n && `${amount(pro)}\u00a0FOR`,
    against > 0n && `${amount(against)}\u00a0AGAINST`,
  ]
    .filter(Boolean)
    .join(", ");

/** The part of the stake that is FOR, in whole percents. */
const forPercent = ({ for: pro, against }: Support) =>
  Number((pro * 100n) / (pro + against));

/**
 * What is staked on a claim, in the space of a line: FOR against AGAINST as a
 * bar, the amounts beside it, and the visitor's own side when they hold one.
 * Its slot lets a list line the bars up from row to row.
 */
export function SupportBar({ support }: SupportBarProps) {
  return (
    <span
      data-slot="support"
      className="inline-flex flex-wrap items-center gap-x-2 gap-y-1 whitespace-nowrap"
    >
      {support === undefined ? (
        <Skeleton className="h-4 w-28 rounded-sm" />
      ) : support === null ? (
        <NoValue label="Support unknown" />
      ) : support.for + support.against === 0n ? (
        "No stake yet"
      ) : (
        <Stakes support={support} />
      )}
    </span>
  );
}

function Stakes({ support }: { support: Support }) {
  return (
    <>
      <span
        aria-hidden
        className="flex h-1.5 w-8 shrink-0 overflow-hidden rounded-full bg-warning @2xl:w-12"
      >
        <span
          className="bg-primary"
          // computed at runtime from the stakes, so an inline style (CLAUDE.md)
          style={{ width: `${forPercent(support)}%` }}
        />
      </span>
      {/* where both sides don't fit, as in an item's panel, the second goes under the first */}
      <span
        className="whitespace-normal tabular-nums"
        title={sidesOf(support, fmtTrust)}
      >
        {sidesOf(support, short)}
      </span>
      {support.mine && (
        <span className="text-contrast">
          {support.mine === "for" ? "You’re FOR" : "You’re AGAINST"}
        </span>
      )}
    </>
  );
}
