import { Link } from "react-router";

import {
  SAFE_THRESHOLD_DOCS,
  safeAppUrl,
} from "@intuition-box/core/treasury/safes";
import { Badge } from "@waveso/ui/badge";

import { AddressLink } from "./address-link";
import { formatTokenAmount, formatUsd } from "./format";
import { SafeLogo } from "./safe-logo";
import type { TreasurySafe } from "./types";

export interface SafeCardProps {
  safe: TreasurySafe;
}

const label = "text-xs font-medium tracking-widest text-subtle uppercase";

const link =
  "rounded-sm text-primary underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-focus/50 focus-visible:outline-hidden";

/**
 * One of the DAO's Safes, in three bands:
 * - what it is and what it holds in all;
 * - its address, its signing rule and the way to the Safe app;
 * - what it holds, token by token, and the way to its transfers.
 */
export function SafeCard({ safe }: SafeCardProps) {
  const titleId = `safe-${safe.key}`;
  const held = safe.holdings.filter((holding) => holding.amount !== "0");
  // a dollar stablecoin's amount is its value: the value is only worth a
  // second figure for a token whose price moves
  const priced = (token: string) => token === "ETH";

  return (
    <section
      aria-labelledby={titleId}
      className="overflow-hidden rounded-lg border border-edge bg-surface"
    >
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 px-5 pt-5">
        <SafeLogo className="h-10 w-10" />
        <div className="min-w-0 flex-1">
          <h2 id={titleId} className="text-lg font-semibold text-contrast">
            {safe.name}
          </h2>
          <p className="text-sm text-muted">{safe.role}</p>
        </div>
        <p className="text-end">
          <span className={`block ${label}`}>Holds</span>
          <span className="font-mono text-2xl font-semibold text-contrast tabular-nums">
            {formatUsd(safe.totalUsd)}
          </span>
        </p>
      </div>

      {/* the account, its signing rule with Safe's own page on it, and the Safe app */}
      <p className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-y border-line px-5 py-3 text-sm">
        <AddressLink address={safe.address} />
        {safe.threshold === null ? (
          <span className="text-muted">The signers could not be read.</span>
        ) : (
          <span className="flex items-center gap-2">
            <Badge variant="secondary">
              {safe.threshold} of {safe.signers.length} signers
            </Badge>
            <a
              href={SAFE_THRESHOLD_DOCS}
              target="_blank"
              rel="noreferrer"
              className={link}
            >
              What this means
            </a>
          </span>
        )}
        <a
          href={safeAppUrl(safe.address)}
          target="_blank"
          rel="noreferrer"
          className={`${link} @2xl:ml-auto`}
        >
          Open in the Safe app
        </a>
      </p>

      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4 p-5">
        <div>
          <h3 className={label}>Holdings</h3>
          {safe.holdings.length === 0 ? (
            <p className="mt-2 text-sm text-muted">
              The balances could not be read.
            </p>
          ) : held.length === 0 ? (
            <p className="mt-2 text-sm text-muted">
              This Safe holds nothing right now.
            </p>
          ) : (
            <dl
              aria-label={`${safe.name} holdings`}
              className="mt-2 flex flex-wrap gap-x-8 gap-y-3"
            >
              {held.map((holding) => (
                <div key={holding.token}>
                  <dt className="text-sm text-muted">{holding.token}</dt>
                  <dd className="font-mono text-contrast tabular-nums">
                    {formatTokenAmount(holding.amount, holding.token)}
                    {priced(holding.token) && (
                      <span className="block text-xs text-subtle">
                        {formatUsd(holding.usd)}
                      </span>
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </div>
        <Link
          to={{ search: `?safe=${safe.key}`, hash: "#transfers" }}
          className={`text-sm ${link}`}
        >
          See its transfers
        </Link>
      </div>
    </section>
  );
}
