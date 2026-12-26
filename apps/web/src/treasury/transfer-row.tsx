import { explorerTxUrl } from "@intuition-box/core/treasury/safes";
import {
  amountOf,
  type LineKind,
  type TransferLine,
} from "@intuition-box/core/treasury/transfer-lines";
import type { Transfer } from "@intuition-box/core/treasury/transfers";
import {
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  Repeat2,
  Waves,
  type LucideIcon,
} from "lucide-react";

import {
  LineDetail,
  LineLink,
  LineName,
  LineTime,
  LineToggle,
  ViewLine,
} from "@/components/view-line";

import { AddressLink } from "./address-link";
import {
  countPayments,
  formatTokenAmount,
  formatUtcMinute,
  formatUtcShortDay,
} from "./format";
import { partyName, safeName, titleOf } from "./transfer-view";

const ICON: Record<LineKind, LucideIcon> = {
  in: ArrowDownLeft,
  payment: ArrowUpRight,
  stream: Waves,
  internal: ArrowRight,
  swap: Repeat2,
};

/** What the money did to the DAO's: a transfer between its Safes did nothing. */
const SIGN: Record<LineKind, string> = {
  in: "+",
  payment: "−",
  stream: "−",
  internal: "",
  swap: "",
};

/** When it was, to the minute, and where its link leads. */
const transactionOf = ({ date }: Pick<Transfer, "date">) =>
  `${formatUtcMinute(date)}. See the transaction`;

/** What transfers of one token come to, "500.00 USDC". */
const inTokens = (transfers: readonly Transfer[]) =>
  `${formatTokenAmount(amountOf(transfers), transfers[0].token)} ${transfers[0].token}`;

export interface TransferRowProps {
  line: TransferLine;
}

/**
 * One line of the Safes' transfers: what it was for, from whom and to whom,
 * how much and when. It opens its transaction, and what a stream paid in a
 * month unfolds onto its payments.
 */
export function TransferRow({ line }: TransferRowProps) {
  const { id, kind, safe, date, transfers } = line;
  const [first] = transfers;
  const Icon = ICON[kind];
  const isStream = kind === "stream";
  // not by its kind: one between the Safes may be known from the receiver's list alone
  const isReceived = first.direction === "in";
  const title = titleOf(line);
  return (
    <ViewLine
      id={id}
      opens={
        isStream
          ? undefined
          : { href: explorerTxUrl(first.hash), title, isExternal: true }
      }
      media={
        <Icon
          aria-hidden
          className={`size-4 ${kind === "in" ? "text-success" : "text-muted"}`}
        />
      }
      end={
        <>
          {kind !== "swap" && (
            <span className="whitespace-nowrap text-contrast tabular-nums">
              {SIGN[kind]}
              {inTokens(transfers)}
            </span>
          )}
          {/* one end of the line, its day and then its arrow */}
          <span>
            <LineTime at={date} arrow={isStream ? undefined : ArrowUpRight}>
              {formatUtcShortDay(date)}
            </LineTime>
          </span>
        </>
      }
      detail={
        isStream &&
        transfers.map((payment) => (
          <LineDetail key={payment.id} end={inTokens([payment])}>
            <a
              href={explorerTxUrl(payment.hash)}
              target="_blank"
              rel="noreferrer"
              title={transactionOf(payment)}
              className="rounded-sm underline-offset-4 hover:text-contrast hover:underline focus-visible:ring-3 focus-visible:ring-focus/50 focus-visible:outline-hidden"
            >
              {formatUtcShortDay(payment.date)}
            </a>
          </LineDetail>
        ))
      }
    >
      {isStream ? (
        <LineName>{title}</LineName>
      ) : (
        <LineLink title={transactionOf(line)}>{title}</LineLink>
      )}{" "}
      {kind === "swap" ? (
        <Swapped line={line} />
      ) : (
        <>
          from{" "}
          {isReceived ? <Party address={first.counterparty} /> : safeName(safe)}{" "}
          to{" "}
          {isReceived ? safeName(safe) : <Party address={first.counterparty} />}
        </>
      )}
      {isStream && (
        <>
          , <LineToggle>{countPayments(transfers.length)}</LineToggle>
        </>
      )}
    </ViewLine>
  );
}

/** The other side of a transfer, by its name when the DAO knows it. */
function Party({ address }: { address: Transfer["counterparty"] }) {
  return <AddressLink address={address} label={partyName(address)} />;
}

/** What a Safe gave for what, in one transaction. */
function Swapped({ line: { safe, transfers } }: TransferRowProps) {
  const legs = (direction: Transfer["direction"]) =>
    transfers
      .filter((leg) => leg.direction === direction)
      .map((leg) => inTokens([leg]))
      .join(" and ");
  return (
    <>
      in {safeName(safe)},{" "}
      <span className="tabular-nums">
        {legs("out")} for {legs("in")}
      </span>
    </>
  );
}
