import type { StreamPayee } from "@intuition-box/core/treasury/funding";
import { explorerTxUrl } from "@intuition-box/core/treasury/safes";
import type { Stream } from "@intuition-box/core/treasury/streams";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@waveso/ui/collapsible";
import type { Address } from "viem";

import { LOCALE } from "@/lib/locale";

import { AddressLink } from "./address-link";
import { formatUsd, formatUsdWhole, formatUtcDay } from "./format";

const monthName = (month: string) =>
  new Date(`${month}-01T00:00:00Z`).toLocaleDateString(LOCALE, {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });

export interface StreamCardProps {
  recipient: Address;
  /** Who the stream pays and what was agreed, when it is one the DAO states. */
  payee?: StreamPayee;
  /** What the chain shows it paid. Missing when no payment was read. */
  stream?: Stream;
}

/**
 * One stream out of the Operations Safe: who it pays, the amount a month
 * (agreed when stated, else the average paid), and what each month paid. The
 * months scroll in the card, and one opens on its payments.
 */
export function StreamCard({ recipient, payee, stream }: StreamCardProps) {
  const months = stream?.months ?? [];
  const most = Math.max(...months.map((m) => m.usd), 1);
  const average = stream?.perMonthUsd ?? null;
  const headline = payee?.perMonthUsd ?? average;
  return (
    <article className="rounded-lg border border-edge bg-surface p-5">
      <h3 className="font-medium text-contrast">
        <AddressLink address={recipient} label={payee?.name} />
      </h3>
      <p className="text-sm text-muted">{payee?.role ?? "Stream"}</p>
      <p className="mt-3 font-mono text-2xl font-semibold text-contrast tabular-nums">
        {headline === null ? "—" : formatUsdWhole(headline)}
        <span className="ml-1.5 font-sans text-sm font-normal text-muted">
          / month
        </span>
      </p>
      {payee && average !== null && (
        <p className="mt-1 text-xs text-subtle">
          Agreed. Paid {formatUsdWhole(average)} on average
        </p>
      )}
      {months.length > 0 ? (
        <ul
          className="mt-4 max-h-64 space-y-1 overflow-y-auto pr-1"
          aria-label="Paid each month"
          // reachable by keyboard, to scroll it
          // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
          tabIndex={0}
        >
          {months.map((m) => {
            const row = (
              <>
                <span className="flex items-baseline justify-between gap-3">
                  <span className="text-muted">
                    {monthName(m.month)}
                    {m.current && " (so far)"}
                  </span>
                  <span className="font-mono text-contrast tabular-nums">
                    {formatUsdWhole(m.usd)}
                  </span>
                </span>
                <span
                  aria-hidden
                  className="mt-1 block h-1 overflow-hidden rounded-full bg-secondary"
                >
                  <span
                    className={`block h-full rounded-full ${m.current ? "bg-primary/50" : "bg-primary"}`}
                    style={{ width: `${(m.usd / most) * 100}%` }}
                  />
                </span>
              </>
            );
            return (
              <li key={m.month} className="text-sm">
                {m.payments.length === 0 ? (
                  <div className="py-1">{row}</div>
                ) : (
                  // a month opens on its payments
                  <Collapsible>
                    <CollapsibleTrigger
                      aria-label={`${monthName(m.month)}: ${formatUsdWhole(m.usd)}, ${m.payments.length} payments`}
                      className="block w-full rounded-sm py-1 text-left hover:bg-secondary/40 focus-visible:ring-2 focus-visible:ring-focus/50 focus-visible:outline-hidden"
                    >
                      {row}
                    </CollapsibleTrigger>
                    <CollapsibleContent>
                      <ul className="mt-1 mb-2 space-y-1 border-l border-line pl-3">
                        {m.payments.map((payment) => (
                          <li
                            key={payment.hash}
                            className="flex items-baseline justify-between gap-3 text-xs"
                          >
                            <a
                              href={explorerTxUrl(payment.hash)}
                              target="_blank"
                              rel="noreferrer"
                              title={`Transaction ${payment.hash}`}
                              className="rounded-sm font-mono text-muted underline-offset-4 hover:text-contrast hover:underline focus-visible:ring-2 focus-visible:ring-focus/50 focus-visible:outline-hidden"
                            >
                              {formatUtcDay(payment.date)}
                            </a>
                            <span className="font-mono text-contrast tabular-nums">
                              {formatUsd(payment.usd)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </CollapsibleContent>
                  </Collapsible>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="mt-4 text-sm text-subtle">No payment read yet.</p>
      )}
      {stream && (
        <p className="mt-4 text-xs text-subtle">
          {stream.payments} payments, the last on{" "}
          {formatUtcDay(stream.lastPaid)}
        </p>
      )}
    </article>
  );
}
