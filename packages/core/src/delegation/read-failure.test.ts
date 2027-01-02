// @vitest-environment node
import { BaseError, ContractFunctionRevertedError } from "viem";
import { describe, expect, it } from "vitest";

import { intuitionTestnet } from "../intuition/network";
import {
  A_GETTER,
  failedRead,
  NODE_URL,
  nodeAnswering,
  type NodeAnswer,
  type ReadThrough,
} from "../test/failed-read";
import { isTheContractsAnswer } from "./read-failure";
import { createDelegationClient } from "./rpc-client";

/** A getter the contract lacks: both Intuition nodes answer a revert with no data (read on 2026-12-30). */
const NO_SUCH_GETTER: NodeAnswer = { reverts: "0x" };
/** An address with no code: the call returns nothing. */
const NO_CODE: NodeAnswer = { returns: "0x" };
const INTERNAL_ERROR: NodeAnswer = {
  error: { code: -32603, message: "Internal error" },
};

const EVERY_WAY: ReadThrough[] = ["call", "batch", "multicall"];

/** Whether viem gave the failure the error of a revert. */
const hasARevertsError = (failure: Error) =>
  failure instanceof BaseError &&
  failure.walk((e) => e instanceof ContractFunctionRevertedError) !== null;

describe("isTheContractsAnswer: whose failure a failed read is", () => {
  it.each(EVERY_WAY)(
    "a revert is the contract's answer, read through %s",
    async (through) => {
      expect(
        isTheContractsAnswer(await failedRead(NO_SUCH_GETTER, through)),
      ).toBe(true);
      expect(
        isTheContractsAnswer(
          await failedRead({ reverts: "0x12345678" }, through),
        ),
      ).toBe(true);
    },
  );

  it.each(EVERY_WAY)(
    "no data at all is the contract's answer, read through %s",
    async (through) => {
      expect(isTheContractsAnswer(await failedRead(NO_CODE, through))).toBe(
        true,
      );
    },
  );

  it.each(EVERY_WAY)(
    "a node's internal error is not, though viem gives it a revert's error, read through %s",
    async (through) => {
      const failure = await failedRead(INTERNAL_ERROR, through);
      expect(hasARevertsError(failure)).toBe(true);
      expect(isTheContractsAnswer(failure)).toBe(false);
    },
  );

  it("the delegation client's own reads tell the two apart", async () => {
    const read = (answer: NodeAnswer) =>
      createDelegationClient(intuitionTestnet, {
        url: NODE_URL,
        fetchFn: nodeAnswering(answer),
      })
        .readContract(A_GETTER)
        .catch((failure: unknown) => failure);
    expect(isTheContractsAnswer(await read(NO_SUCH_GETTER))).toBe(true);
    expect(isTheContractsAnswer(await read(NO_CODE))).toBe(true);
    expect(isTheContractsAnswer(await read(INTERNAL_ERROR))).toBe(false);
  });

  it("a node or a network that refuses the request is not", async () => {
    const refusals: NodeAnswer[] = [
      { error: { code: -32000, message: "header not found" } },
      { error: { code: -31002, message: "Bandwidth limit exceeded" } },
      { status: 429 },
      { status: 503 },
    ];
    for (const refusal of refusals)
      expect(isTheContractsAnswer(await failedRead(refusal, "call"))).toBe(
        false,
      );
  });

  it("a revert the node words under another code is the contract's answer", async () => {
    const worded: NodeAnswer = {
      error: { code: -32000, message: "execution reverted" },
    };
    expect(isTheContractsAnswer(await failedRead(worded, "call"))).toBe(true);
  });

  it("an error that is not viem's is not", () => {
    expect(isTheContractsAnswer(new Error("execution reverted"))).toBe(false);
    expect(isTheContractsAnswer("execution reverted")).toBe(false);
    expect(isTheContractsAnswer(undefined)).toBe(false);
  });
});
