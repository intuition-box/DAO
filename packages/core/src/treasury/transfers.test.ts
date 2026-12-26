import { describe, expect, it } from "vitest";
import { ZodError } from "zod";

import { SAFES, type Safe } from "./safes";
import {
  coveredSince,
  mergeTransfers,
  monthlyFlows,
  toTransfers,
  type Transfer,
} from "./transfers";

const [OPERATIONS, TREASURY] = SAFES as readonly [Safe, Safe];
const USDC = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
const USDT = "0xdAC17F958D2ee523a2206206994597C13D831ec7";
const SPAM = "0x1111111111111111111111111111111111111111";
const CONTRIBUTOR = "0x2222222222222222222222222222222222222222";
const FUNDER = "0x3333333333333333333333333333333333333333";
// stands for an exchange's settlement contract
const SETTLEMENT = "0x9008D19f58AAbD9eD0D60971565AA8510560ab41";
// a poisoner's address: the contributor's first and last characters
const LOOK_ALIKE = "0x2222000000000000000000000000000000002222";

const hash = (n: number) => `0x${n.toString(16).padStart(64, "0")}`;

interface RowInput {
  n: number;
  from: string;
  to: string;
  value: string;
  tokenAddress?: string | null;
  type?: string;
  executionDate?: string;
}

/** A row as the Safe Transaction Service sends it. */
const row = ({
  n,
  from,
  to,
  value,
  tokenAddress = USDC,
  type = tokenAddress === null ? "ETHER_TRANSFER" : "ERC20_TRANSFER",
  executionDate = "2026-11-03T10:00:00Z",
}: RowInput) => ({
  type,
  executionDate,
  blockNumber: 21_000_000 + n,
  transactionHash: hash(n),
  from,
  to,
  value,
  tokenId: null,
  tokenAddress,
  tokenInfo:
    tokenAddress === null
      ? null
      : { symbol: "USDT", decimals: 6, trusted: true, logoUri: "" },
  transferId: `e${hash(n).slice(2)}0`,
});

const page = (results: unknown[], next: string | null = null) => ({
  count: results.length,
  next,
  previous: null,
  results,
});

describe("toTransfers: what the DAO counts in a Safe's transfers", () => {
  it("normalizes a payout and a funding, with exact amounts", () => {
    const transfers = toTransfers(
      page([
        row({
          n: 1,
          from: OPERATIONS.address,
          to: CONTRIBUTOR,
          value: "1500500000",
        }),
        row({
          n: 2,
          from: FUNDER,
          to: OPERATIONS.address,
          value: "250000000",
          tokenAddress: USDT,
        }),
      ]),
      OPERATIONS,
      2000,
    );
    expect(transfers).toStrictEqual([
      {
        id: `e${hash(1).slice(2)}0`,
        safe: "operations",
        date: "2026-11-03T10:00:00.000Z",
        hash: hash(1),
        direction: "out",
        internal: false,
        exchange: false,
        counterparty: CONTRIBUTOR,
        token: "USDC",
        amount: "1500.5",
        usd: 1500.5,
      },
      {
        id: `e${hash(2).slice(2)}0`,
        safe: "operations",
        date: "2026-11-03T10:00:00.000Z",
        hash: hash(2),
        direction: "in",
        internal: false,
        exchange: false,
        counterparty: FUNDER,
        token: "USDT",
        amount: "250",
        usd: 250,
      },
    ]);
  });

  it("prices ETH with the price it is given", () => {
    const [transfer] = toTransfers(
      page([
        row({
          n: 1,
          from: FUNDER,
          to: TREASURY.address,
          value: "500000000000000000",
          tokenAddress: null,
        }),
      ]),
      TREASURY,
      3000,
    );
    expect(transfer).toMatchObject({ token: "ETH", amount: "0.5", usd: 1500 });
  });

  it("reads a Safe's address in lowercase as the same Safe", () => {
    const [transfer] = toTransfers(
      page([
        row({
          n: 1,
          from: OPERATIONS.address.toLowerCase(),
          to: CONTRIBUTOR,
          value: "5000000",
        }),
      ]),
      OPERATIONS,
      null,
    );
    expect(transfer.direction).toBe("out");
  });

  it("drops a token outside the allowlist, even one that calls itself USDT", () => {
    const transfers = toTransfers(
      page([
        row({
          n: 1,
          from: FUNDER,
          to: OPERATIONS.address,
          value: "900000000000",
          tokenAddress: SPAM,
        }),
        row({
          n: 2,
          from: FUNDER,
          to: OPERATIONS.address,
          value: "1",
          tokenAddress: SPAM,
          type: "ERC721_TRANSFER",
        }),
      ]),
      OPERATIONS,
      2000,
    );
    expect(transfers).toStrictEqual([]);
  });

  it("drops dust: a transfer worth less than $1", () => {
    const transfers = toTransfers(
      page([
        // 0.0003 USDT from a look-alike address, right after a payout
        row({
          n: 1,
          from: LOOK_ALIKE,
          to: OPERATIONS.address,
          value: "300",
          tokenAddress: USDT,
        }),
        row({
          n: 2,
          from: LOOK_ALIKE,
          to: OPERATIONS.address,
          value: "999999",
        }),
        // 0.0001 ETH at $2,000 is 20 cents
        row({
          n: 3,
          from: LOOK_ALIKE,
          to: OPERATIONS.address,
          value: "100000000000000",
          tokenAddress: null,
        }),
        row({
          n: 4,
          from: FUNDER,
          to: OPERATIONS.address,
          value: "1000000",
        }),
      ]),
      OPERATIONS,
      2000,
    );
    expect(transfers.map((t) => t.amount)).toStrictEqual(["1"]);
  });

  it("keeps an ETH transfer at $0 when the ETH price is unknown", () => {
    const [transfer] = toTransfers(
      page([
        row({
          n: 1,
          from: FUNDER,
          to: OPERATIONS.address,
          value: "100000000000000",
          tokenAddress: null,
        }),
      ]),
      OPERATIONS,
      null,
    );
    expect(transfer).toMatchObject({ token: "ETH", amount: "0.0001", usd: 0 });
  });

  it("tags a transfer between the two Safes internal, from either side", () => {
    const refill = row({
      n: 1,
      from: TREASURY.address,
      to: OPERATIONS.address,
      value: "2000000000",
    });
    expect(toTransfers(page([refill]), TREASURY, 2000)[0]).toMatchObject({
      safe: "treasury",
      direction: "out",
      internal: true,
      counterparty: OPERATIONS.address,
    });
    expect(toTransfers(page([refill]), OPERATIONS, 2000)[0]).toMatchObject({
      safe: "operations",
      direction: "in",
      internal: true,
      counterparty: TREASURY.address,
    });
  });

  it("tags both legs of a swap: one transaction pays the Safe and is paid by it", () => {
    const sold = row({
      n: 7,
      from: TREASURY.address,
      to: SETTLEMENT,
      value: "10010000000",
      tokenAddress: USDT,
    });
    // the same transaction, so the same hash, with its own transfer ID
    const bought = {
      ...row({
        n: 7,
        from: SETTLEMENT,
        to: TREASURY.address,
        value: "10000460000",
      }),
      transferId: `e${hash(7).slice(2)}1`,
    };
    const payout = row({
      n: 8,
      from: TREASURY.address,
      to: CONTRIBUTOR,
      value: "6900000000",
    });
    const funding = row({
      n: 9,
      from: FUNDER,
      to: TREASURY.address,
      value: "500000000",
    });
    const transfers = toTransfers(
      page([sold, bought, payout, funding]),
      TREASURY,
      2000,
    );
    expect(
      transfers.map((t) => [t.direction, t.token, t.exchange, t.internal]),
    ).toStrictEqual([
      ["out", "USDT", true, false],
      ["in", "USDC", true, false],
      ["out", "USDC", false, false],
      ["in", "USDC", false, false],
    ]);
    // the swap touches neither column: the unrelated in and out still count
    expect(monthlyFlows(transfers)).toStrictEqual([
      { month: "2026-11", in: 500, out: 6900 },
    ]);
    expect(monthlyFlows(transfers.slice(0, 2))).toStrictEqual([]);
  });

  it("keeps a transfer between the two Safes internal, not a swap", () => {
    // a refill and, in the same transaction, a payment back: still two refills
    const refill = row({
      n: 7,
      from: TREASURY.address,
      to: OPERATIONS.address,
      value: "2000000000",
    });
    const back = {
      ...row({
        n: 7,
        from: OPERATIONS.address,
        to: TREASURY.address,
        value: "50000000",
        tokenAddress: USDT,
      }),
      transferId: `e${hash(7).slice(2)}1`,
    };
    for (const safe of [TREASURY, OPERATIONS])
      expect(
        toTransfers(page([refill, back]), safe, 2000).map((t) => [
          t.internal,
          t.exchange,
        ]),
      ).toStrictEqual([
        [true, false],
        [true, false],
      ]);
  });

  it("does not call a swap what dust made look like one", () => {
    // dust sent into the payout's own transaction is dropped before the check
    const payout = row({
      n: 7,
      from: OPERATIONS.address,
      to: CONTRIBUTOR,
      value: "250000000",
    });
    const dust = {
      ...row({
        n: 7,
        from: LOOK_ALIKE,
        to: OPERATIONS.address,
        value: "300",
        tokenAddress: USDT,
      }),
      transferId: `e${hash(7).slice(2)}1`,
    };
    expect(
      toTransfers(page([payout, dust]), OPERATIONS, 2000).map(
        (t) => t.exchange,
      ),
    ).toStrictEqual([false]);
  });

  it("leaves out a malformed row and keeps the good ones", () => {
    const transfers = toTransfers(
      page([
        row({ n: 1, from: FUNDER, to: OPERATIONS.address, value: "5000000" }),
        {
          ...row({ n: 2, from: FUNDER, to: OPERATIONS.address, value: "1" }),
          value: "12.5",
        },
        {
          ...row({
            n: 3,
            from: "not an address",
            to: OPERATIONS.address,
            value: "5000000",
          }),
        },
        { type: "ERC20_TRANSFER" },
        null,
        row({
          n: 4,
          from: FUNDER,
          to: OPERATIONS.address,
          value: "7000000",
          executionDate: "yesterday",
        }),
        row({
          n: 5,
          from: OPERATIONS.address,
          to: CONTRIBUTOR,
          value: "6000000",
        }),
      ]),
      OPERATIONS,
      2000,
    );
    expect(transfers.map((t) => t.amount)).toStrictEqual(["5", "6"]);
  });

  it("drops a transfer that does not touch the Safe, or goes from it to itself", () => {
    const transfers = toTransfers(
      page([
        row({ n: 1, from: FUNDER, to: CONTRIBUTOR, value: "5000000" }),
        row({
          n: 2,
          from: OPERATIONS.address,
          to: OPERATIONS.address,
          value: "5000000",
        }),
      ]),
      OPERATIONS,
      2000,
    );
    expect(transfers).toStrictEqual([]);
  });

  it("throws when the answer is not a transfers page", () => {
    expect(() =>
      toTransfers({ detail: "Too many requests" }, OPERATIONS, 2000),
    ).toThrow(ZodError);
  });
});

describe("coveredSince: how far back one page goes", () => {
  it("is null when the page holds the whole history", () => {
    expect(
      coveredSince(
        page([row({ n: 1, from: FUNDER, to: TREASURY.address, value: "1" })]),
      ),
    ).toBeNull();
  });

  it("is the oldest row's date, spam included, when older transfers exist", () => {
    expect(
      coveredSince(
        page(
          [
            row({ n: 1, from: FUNDER, to: TREASURY.address, value: "5000000" }),
            row({
              n: 2,
              from: FUNDER,
              to: TREASURY.address,
              value: "1",
              tokenAddress: SPAM,
              executionDate: "2026-08-14T09:30:00Z",
            }),
          ],
          "https://api.safe.global/next",
        ),
      ),
    ).toBe("2026-08-14T09:30:00.000Z");
  });
});

const transfer = (over: Partial<Transfer>): Transfer => ({
  id: "e1",
  safe: "operations",
  date: "2026-11-03T10:00:00.000Z",
  hash: hash(1) as Transfer["hash"],
  direction: "out",
  internal: false,
  exchange: false,
  counterparty: CONTRIBUTOR,
  token: "USDC",
  amount: "100",
  usd: 100,
  ...over,
});

describe("mergeTransfers: both Safes as one list", () => {
  it("sorts newest first and shows a refill once, as the sender's row", () => {
    const refillOut = transfer({
      id: "refill",
      safe: "treasury",
      internal: true,
      counterparty: OPERATIONS.address,
      date: "2026-11-02T10:00:00.000Z",
    });
    const refillIn = transfer({
      ...refillOut,
      safe: "operations",
      direction: "in",
      counterparty: TREASURY.address,
    });
    const payout = transfer({ id: "payout" });
    const funding = transfer({
      id: "funding",
      safe: "treasury",
      direction: "in",
      date: "2026-11-01T10:00:00.000Z",
    });
    expect(
      mergeTransfers([
        [payout, refillIn],
        [refillOut, funding],
      ]),
    ).toStrictEqual([payout, refillOut, funding]);
  });

  it("keeps the receiving side of a refill when the sender's list is missing", () => {
    const refillIn = transfer({
      id: "refill",
      direction: "in",
      internal: true,
    });
    expect(mergeTransfers([[refillIn], []])).toStrictEqual([refillIn]);
  });
});

describe("monthlyFlows: money in and out per UTC month", () => {
  it("sums each direction per month, newest month first", () => {
    expect(
      monthlyFlows([
        transfer({ usd: 100 }),
        transfer({ usd: 50.5 }),
        transfer({ direction: "in", usd: 2000 }),
        transfer({ date: "2026-12-01T08:00:00.000Z", usd: 10 }),
        transfer({ date: "2026-09-15T08:00:00.000Z", direction: "in", usd: 7 }),
      ]),
    ).toStrictEqual([
      { month: "2026-12", in: 0, out: 10 },
      { month: "2026-11", in: 2000, out: 150.5 },
      { month: "2026-09", in: 7, out: 0 },
    ]);
  });

  it("leaves transfers between the two Safes out of both totals", () => {
    expect(
      monthlyFlows([
        transfer({ internal: true, usd: 2000 }),
        transfer({ internal: true, direction: "in", usd: 2000 }),
        transfer({ usd: 100 }),
      ]),
    ).toStrictEqual([{ month: "2026-11", in: 0, out: 100 }]);
  });

  it("buckets by the UTC month, whatever offset the service wrote the date in", () => {
    // 23:30 on November 30 in New York is already December 1 in UTC
    const transfers = toTransfers(
      page([
        row({
          n: 1,
          from: OPERATIONS.address,
          to: CONTRIBUTOR,
          value: "5000000",
          executionDate: "2026-11-30T23:30:00-05:00",
        }),
        row({
          n: 2,
          from: OPERATIONS.address,
          to: CONTRIBUTOR,
          value: "9000000",
          executionDate: "2026-11-30T23:59:59Z",
        }),
      ]),
      OPERATIONS,
      2000,
    );
    expect(transfers[0].date).toBe("2026-12-01T04:30:00.000Z");
    expect(monthlyFlows(transfers)).toStrictEqual([
      { month: "2026-12", in: 0, out: 5 },
      { month: "2026-11", in: 0, out: 9 },
    ]);
  });

  it("has no row for an empty list", () => {
    expect(monthlyFlows([])).toStrictEqual([]);
  });
});
