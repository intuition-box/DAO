import type { Address, Hex } from "viem";
import { describe, expect, it } from "vitest";

import { amountOf, transferLines } from "./transfer-lines";
import type { Transfer } from "./transfers";

const ZET: Address = `0x${"aa".repeat(20)}`;
const MAX: Address = `0x${"bb".repeat(20)}`;
const hash = (n: number): Hex => `0x${n.toString(16).padStart(64, "0")}`;

let count = 0;
const transfer = (over: Partial<Transfer> = {}): Transfer => {
  count += 1;
  return {
    id: `t${count}`,
    safe: "operations",
    date: "2026-12-03T10:00:00.000Z",
    hash: hash(count),
    direction: "out",
    internal: false,
    exchange: false,
    counterparty: ZET,
    token: "USDC",
    amount: "500",
    usd: 500,
    ...over,
  };
};
const stream = (date: string, over: Partial<Transfer> = {}) =>
  transfer({ date: `${date}T10:00:00.000Z`, stream: true, ...over });

describe("transferLines", () => {
  it("has a line for each transfer, by what it does to the DAO's money", () => {
    const received = transfer({ direction: "in" });
    const paid = transfer({ note: "Mission 12" });
    const moved = transfer({ internal: true });
    expect(transferLines([received, paid, moved])).toEqual([
      expect.objectContaining({ id: received.id, kind: "in" }),
      expect.objectContaining({ id: paid.id, kind: "payment" }),
      expect.objectContaining({ id: moved.id, kind: "internal" }),
    ]);
  });

  it("has one line for a swap, with both of its legs", () => {
    const sold = transfer({ exchange: true, token: "USDT", hash: hash(900) });
    const bought = transfer({
      exchange: true,
      direction: "in",
      hash: hash(900),
    });
    const other = transfer({ exchange: true, hash: hash(901) });
    const lines = transferLines([sold, bought, other]);
    expect(lines.map(({ kind }) => kind)).toEqual(["swap", "swap"]);
    expect(lines[0].transfers).toEqual([sold, bought]);
  });

  it("has one line for what a stream paid someone in a month, dated by its last payment", () => {
    const payments = [
      stream("2026-12-24"),
      stream("2026-12-10"),
      // the same account, written in another case
      stream("2026-12-01", {
        counterparty: "0xAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
      }),
    ];
    const lines = transferLines([
      payments[0],
      transfer(),
      ...payments.slice(1),
    ]);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({
      kind: "stream",
      safe: "operations",
      date: payments[0].date,
      transfers: payments,
    });
  });

  it("keeps apart the streams of another month, account, token or Safe", () => {
    expect(
      transferLines([
        stream("2026-12-24"),
        stream("2026-11-30"),
        stream("2026-12-24", { counterparty: MAX }),
        stream("2026-12-24", { token: "USDT" }),
        stream("2026-12-24", { safe: "treasury" }),
      ]),
    ).toHaveLength(5);
  });

  it("keeps the order it is given", () => {
    const all = [transfer(), transfer({ direction: "in" }), transfer()];
    expect(transferLines(all).map(({ id }) => id)).toEqual(
      all.map(({ id }) => id),
    );
  });
});

describe("amountOf", () => {
  it("adds amounts up without losing a digit", () => {
    const of = (...amounts: string[]) =>
      amountOf(amounts.map((amount) => transfer({ amount })));
    expect(of("0.1", "0.2")).toBe("0.3");
    expect(of("163.234567", "0.000001")).toBe("163.234568");
    expect(of("0.000000000000000001", "1")).toBe("1.000000000000000001");
    expect(of("20000")).toBe("20000");
  });
});
