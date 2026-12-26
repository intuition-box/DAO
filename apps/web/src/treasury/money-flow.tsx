import { FUNDER, STREAMS_BY } from "@intuition-box/core/treasury/funding";

import { formatUsdWhole } from "./format";

/**
 * The pieces that tie the treasury page into one path, read from top to
 * bottom: the funder, then a link between each stop and the next.
 */

/** What links one stop to the one under it: how much a month, and what commits it. */
export function FlowLink({
  usd,
  basis,
  streamed = false,
  signedIn,
  tone = "primary",
}: {
  usd: number;
  basis: string;
  /** The money moves as a stream: the arrow names what runs it. */
  streamed?: boolean;
  /** The money is paid by hand from this Safe: the arrow says so and opens it in the Safe app. */
  signedIn?: string;
  /** The branch's color: green for what is streamed and the funding, blue for what is paid by hand. */
  tone?: "primary" | "info";
}) {
  return (
    <p className="flex items-center justify-center gap-3 py-3">
      <span
        aria-hidden
        className={`text-2xl leading-none ${tone === "info" ? "text-info" : "text-primary"}`}
      >
        ↓
      </span>
      <span>
        <span className="block font-mono text-sm font-medium text-contrast tabular-nums">
          {formatUsdWhole(usd)} / month
        </span>
        <span className="block text-xs text-subtle">{basis}</span>
      </span>
      {streamed && (
        <a
          href={STREAMS_BY.url}
          target="_blank"
          rel="noreferrer"
          className="rounded-full border border-edge px-2.5 py-1 text-xs text-muted hover:text-contrast focus-visible:ring-2 focus-visible:ring-focus/50 focus-visible:outline-hidden"
        >
          Streamed with{" "}
          <span className="font-medium text-primary">{STREAMS_BY.name}</span>
        </a>
      )}
      {signedIn && (
        <a
          href={signedIn}
          target="_blank"
          rel="noreferrer"
          className="rounded-full border border-edge px-2.5 py-1 text-xs text-muted hover:text-contrast focus-visible:ring-2 focus-visible:ring-focus/50 focus-visible:outline-hidden"
        >
          Signed in <span className="font-medium text-info">Safe</span>
        </a>
      )}
    </p>
  );
}

/**
 * Where the DAO's money comes from, the first stop of the path: its one funder
 * today, and beside it the place left for income of its own.
 */
export function FunderCard() {
  return (
    <div className="grid gap-x-4 @3xl:grid-cols-2">
      <div className="rounded-lg border border-edge bg-surface p-5">
        <h3 className="text-lg font-semibold text-contrast">{FUNDER.name}</h3>
        <p className="mt-1 text-sm text-muted">
          Funds Intuition Box every month, under a services agreement.
        </p>
      </div>
      {/* the funding leaves from under the Foundation, not from the pair */}
      <div className="@3xl:col-start-1 @3xl:row-start-2">
        <FlowLink usd={FUNDER.perMonthUsd} basis={FUNDER.basis} />
      </div>
      {/* beside the Foundation and as tall, where there is room */}
      <div className="mb-3 rounded-lg border border-dashed border-edge p-5 @3xl:col-start-2 @3xl:row-start-1 @3xl:mb-0">
        <h3 className="text-lg font-semibold text-contrast">Other income</h3>
        <p className="mt-1 text-sm text-muted">
          None yet. The DAO is looking for ways to earn beyond the Foundation’s
          funding, to become self-sustaining.
        </p>
      </div>
    </div>
  );
}
