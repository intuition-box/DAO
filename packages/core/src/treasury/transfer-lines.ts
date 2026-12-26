import { formatUnits, parseUnits } from "viem";

import type { SafeKey } from "./safes";
import type { Transfer } from "./transfers";

/**
 * The transfers as people read them, one line for each thing that happened:
 * the two legs of a swap are one, and so is what a stream paid someone in a
 * month, little by little.
 */

export type LineKind = "in" | "payment" | "stream" | "internal" | "swap";

export interface TransferLine {
  id: string;
  kind: LineKind;
  /** The Safe it left, or came into. */
  safe: SafeKey;
  /** When the last of its transfers was, ISO 8601 in UTC. */
  date: string;
  /** Its transfers, newest first: one, unless it is a swap or a stream. */
  transfers: readonly Transfer[];
}

const kindOf = (transfer: Transfer): LineKind => {
  if (transfer.internal) return "internal";
  if (transfer.exchange) return "swap";
  if (transfer.direction === "in") return "in";
  return transfer.stream ? "stream" : "payment";
};

/** The line a transfer is on, by what it shares with the others there. */
const lineOf = (transfer: Transfer, kind: LineKind): string => {
  const { id, safe, hash, counterparty, token, date } = transfer;
  if (kind === "swap") return `swap:${safe}:${hash}`;
  return kind === "stream"
    ? `stream:${safe}:${counterparty.toLowerCase()}:${token}:${date.slice(0, 7)}`
    : id;
};

/** The lines of `transfers`, given newest first, in the same order. */
export function transferLines(transfers: readonly Transfer[]): TransferLine[] {
  const lines = new Map<string, TransferLine & { transfers: Transfer[] }>();
  for (const transfer of transfers) {
    const kind = kindOf(transfer);
    const id = lineOf(transfer, kind);
    const known = lines.get(id);
    if (known) known.transfers.push(transfer);
    else
      lines.set(id, {
        id,
        kind,
        safe: transfer.safe,
        date: transfer.date,
        transfers: [transfer],
      });
  }
  return [...lines.values()];
}

/** More decimals than any token has, so that nothing is lost. */
const DECIMALS = 18;

/** What transfers of one token come to, exact, in token units. */
export const amountOf = (transfers: readonly Transfer[]): string =>
  formatUnits(
    transfers.reduce(
      (sum, { amount }) => sum + parseUnits(amount, DECIMALS),
      0n,
    ),
    DECIMALS,
  );
