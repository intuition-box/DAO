import { payeeNameAt } from "@intuition-box/core/treasury/funding";
import {
  SAFES,
  safeAt,
  type SafeKey,
} from "@intuition-box/core/treasury/safes";
import type {
  LineKind,
  TransferLine,
} from "@intuition-box/core/treasury/transfer-lines";
import { z } from "zod";

import { groupBy } from "@/components/view-groups";
import { viewAddress } from "@/components/view-state";

/** What the list can be narrowed to, by what a transfer does to the DAO's money. */
export const SHOWN: Record<
  "received" | "paid" | "moved",
  { label: string; kinds: readonly LineKind[] }
> = {
  received: { label: "Received", kinds: ["in"] },
  paid: { label: "Paid out", kinds: ["payment", "stream"] },
  moved: { label: "Moved", kinds: ["internal", "swap"] },
};

export const TRANSFER_VIEW = viewAddress(
  "show",
  z.object({
    show: z.enum(["received", "paid", "moved"]).nullable().catch(null),
    safe: z.enum(["operations", "treasury"]).nullable().catch(null),
  }),
);

export type TransferViewState = ReturnType<typeof TRANSFER_VIEW.read>;

export const safeName = (key: SafeKey): string =>
  SAFES.find((safe) => safe.key === key)?.name ?? key;

/** An address by its name, the other Safe's or that of someone the DAO pays regularly. */
export const partyName = (address: string): string | undefined =>
  safeAt(address)?.name ?? payeeNameAt(address);

/** What a line is called without a note. */
const KIND: Record<LineKind, string> = {
  in: "Money in",
  payment: "Payment",
  stream: "Stream",
  internal: "Internal transfer",
  swap: "Swap",
};

/** What a line is about: the note the signers wrote, or what it is. */
export const titleOf = ({ kind, transfers }: TransferLine): string =>
  transfers[0].note ?? KIND[kind];

/** What a search looks through in a line: what it is and its note, the Safe, the other side, and the tokens. */
export const wordsOf = ({ kind, safe, transfers }: TransferLine): string =>
  [
    KIND[kind],
    safeName(safe),
    ...transfers.flatMap(({ note, counterparty, token }) => [
      note,
      counterparty,
      partyName(counterparty),
      token,
    ]),
  ].join(" ");

/** Whether a line is in what the view asks for. A transfer between the two Safes is both's. */
export const isShown = (
  { kind, safe }: TransferLine,
  view: TransferViewState,
): boolean =>
  (!view.show || SHOWN[view.show].kinds.includes(kind)) &&
  (!view.safe || view.safe === safe || kind === "internal");

/** The lines under their UTC month, "2026-11". */
export const byMonth = (lines: readonly TransferLine[]) =>
  groupBy(lines, ({ date }) => ({ id: date.slice(0, 7) }));
