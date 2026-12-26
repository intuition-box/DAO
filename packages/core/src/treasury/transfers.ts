import {
  formatUnits,
  getAddress,
  isAddress,
  type Address,
  type Hex,
} from "viem";
import { z } from "zod";

import { usdValue } from "./holdings";
import {
  safeAt,
  tokenAt,
  type Safe,
  type SafeKey,
  type TokenSymbol,
} from "./safes";

/**
 * The Safes' transfers, as the Safe Transaction Service lists them, turned
 * into what the DAO counts. Attackers poison these lists: spam tokens, and
 * dust from look-alike addresses sent right after each payout, hoping someone
 * copies the wrong address from the history. So only allowlisted tokens are
 * kept, and nothing worth less than a dollar.
 */

/** A transfer worth less than this is dust, and dropped. */
export const MIN_TRANSFER_USD = 1;

// lowercase addresses pass too: the service's checksums are not relied on
const address = z
  .string()
  .refine((v) => isAddress(v, { strict: false }))
  .transform((v) => getAddress(v));

const transferRowSchema = z.object({
  type: z.string(),
  executionDate: z
    .string()
    .refine((v) => !Number.isNaN(Date.parse(v)))
    .transform((v) => new Date(v).toISOString()),
  transactionHash: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
  from: address,
  to: address,
  // raw units: only an ERC-20 or ETH row needs one, an NFT row has none
  value: z.string().regex(/^\d+$/).nullish(),
  tokenAddress: address.nullable(),
  transferId: z.string().min(1),
});

/** One page of `GET /v1/safes/<address>/transfers/`. Rows are checked one by one. */
export const transfersPageSchema = z.object({
  next: z.string().nullish(),
  results: z.array(z.unknown()),
});

export interface Transfer {
  /** The service's `transferId`: the same on both Safes for a transfer between them. */
  id: string;
  /** The Safe whose list this row comes from. */
  safe: SafeKey;
  /** When the transaction was executed, ISO 8601 in UTC. */
  date: string;
  hash: Hex;
  /** Seen from `safe`. */
  direction: "in" | "out";
  /** Between the DAO's two Safes: a refill, not money in or out. */
  internal: boolean;
  /**
   * One leg of a swap: the Safe sent one token and received another in the
   * same transaction. The DAO's money changed form, none came in or went out.
   */
  exchange: boolean;
  counterparty: Address;
  token: TokenSymbol;
  /** Exact, in token units ("1500.5"), never rounded. */
  amount: string;
  usd: number;
  /** What the signers wrote on the Safe transaction, when they did (see `notes.ts`). */
  note?: string;
  /** Paid by a module of the Safe, not by a transaction its signers signed (see `streams.ts`). */
  stream?: boolean;
}

/**
 * The transfers of `safe` worth counting, from the service's raw answer, in
 * the order given. A row the schema rejects is left out and the others kept.
 * Throws a `ZodError` when the answer is not a transfers page at all.
 */
export function toTransfers(
  raw: unknown,
  safe: Safe,
  ethPrice: number | null,
): Transfer[] {
  const page = transfersPageSchema.parse(raw);
  const transfers = page.results.flatMap((result): Transfer[] => {
    const parsed = transferRowSchema.safeParse(result);
    if (!parsed.success) return [];
    const row = parsed.data;

    const isEther = row.type === "ETHER_TRANSFER";
    if (!isEther && row.type !== "ERC20_TRANSFER") return [];
    if (isEther !== (row.tokenAddress === null)) return [];
    // by contract address: a fake "USDT" has the symbol but not the address
    const token = tokenAt(row.tokenAddress);
    if (!token || row.value === null || row.value === undefined) return [];

    const isOut = row.from === safe.address;
    const isIn = row.to === safe.address;
    if (isOut === isIn) return [];
    const counterparty = isOut ? row.to : row.from;

    const value = BigInt(row.value);
    const usd = usdValue(token, value, ethPrice);
    // without an ETH price an ETH transfer cannot be told from dust: it stays
    const isPriced = token.isStable || ethPrice !== null;
    if (isPriced && usd < MIN_TRANSFER_USD) return [];

    return [
      {
        id: row.transferId,
        safe: safe.key,
        date: row.executionDate,
        // checked by the schema's pattern, which TypeScript cannot see
        hash: row.transactionHash as Hex,
        direction: isOut ? "out" : "in",
        internal: safeAt(counterparty) !== undefined,
        exchange: false,
        counterparty,
        token: token.symbol,
        amount: formatUnits(value, token.decimals),
        usd,
      },
    ];
  });

  // A swap is told by its shape, whatever exchange carried it: the Safe both
  // pays and is paid in one transaction. Refills are not part of that shape.
  const directions = new Map<Hex, Set<Transfer["direction"]>>();
  for (const transfer of transfers) {
    if (transfer.internal) continue;
    const seen = directions.get(transfer.hash) ?? new Set();
    directions.set(transfer.hash, seen.add(transfer.direction));
  }
  return transfers.map((transfer) =>
    !transfer.internal && directions.get(transfer.hash)?.size === 2
      ? { ...transfer, exchange: true }
      : transfer,
  );
}

/**
 * The date before which the page says nothing: its oldest row's, spam
 * included, when the service has older transfers it did not send. `null` when
 * the page holds the Safe's whole history.
 */
export function coveredSince(raw: unknown): string | null {
  const page = transfersPageSchema.parse(raw);
  if (!page.next) return null;
  const dates = page.results.flatMap((result) => {
    const row = z
      .object({ executionDate: transferRowSchema.shape.executionDate })
      .safeParse(result);
    return row.success ? [row.data.executionDate] : [];
  });
  return dates.length ? dates.reduce((a, b) => (a < b ? a : b)) : null;
}

/**
 * Both Safes' transfers as one list, newest first. A transfer between the two
 * Safes is in both lists: it is shown once, as the sending Safe's row.
 */
export function mergeTransfers(
  lists: readonly (readonly Transfer[])[],
): Transfer[] {
  const byId = new Map<string, Transfer>();
  for (const transfer of lists.flat()) {
    const seen = byId.get(transfer.id);
    if (!seen || (seen.direction === "in" && transfer.direction === "out"))
      byId.set(transfer.id, transfer);
  }
  // ISO dates in UTC sort as text; the ID settles transfers of one block
  return [...byId.values()].sort(
    (a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id),
  );
}

export interface MonthlyFlow {
  /** The UTC month, as "2026-11". */
  month: string;
  /** USD received from outside the DAO's Safes. */
  in: number;
  /** USD sent outside the DAO's Safes. */
  out: number;
}

/**
 * Money in and out per UTC month, newest month first. Transfers between the
 * two Safes and the legs of a swap move nothing in or out of the DAO, so they
 * are not counted: the small gap between a swap's legs is its cost, and is
 * not counted either. A month with no counted transfer has no row.
 */
export function monthlyFlows(transfers: readonly Transfer[]): MonthlyFlow[] {
  const byMonth = new Map<string, MonthlyFlow>();
  for (const transfer of transfers) {
    if (transfer.internal || transfer.exchange) continue;
    // the dates are ISO strings in UTC, so the month is their first 7 letters
    const month = transfer.date.slice(0, 7);
    const flow = byMonth.get(month) ?? { month, in: 0, out: 0 };
    flow[transfer.direction] += transfer.usd;
    byMonth.set(month, flow);
  }
  return [...byMonth.values()].sort((a, b) => b.month.localeCompare(a.month));
}
