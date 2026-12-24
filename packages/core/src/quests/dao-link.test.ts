import {
  ContractFunctionExecutionError,
  ContractFunctionRevertedError,
  ContractFunctionZeroDataError,
  HttpRequestError,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { describe, expect, it } from "vitest";

import { questVoteEnforcerAbi } from "../delegation/quest-vote-enforcer";
import { readDaoLink } from "./dao-link";

const ENFORCER: Address = "0x22AD5425b1e64e48D57f869C84b09853c31EdDC6";
const MULTIVAULT: Address = "0x6E35cF57A41fA15eA0EaE9C33e751b01A784Fe7e";
const SAFE: Address = "0x73AAEc7C83d76EaE2Ae5D7C521FDa64910839658";
const DAO: Hex = `0x${"da".repeat(32)}`;
const COLLECTION: Hex = `0x${"c0".repeat(32)}`;
const IS_DOMAIN_OF: Hex = `0x${"d0".repeat(32)}`;
const LINK: Hex = `0x${"1c".repeat(32)}`;
const OTHER: Hex = `0x${"ff".repeat(32)}`;
const CURVE = 1n;

const refusedWith = (
  cause: ContractFunctionRevertedError | ContractFunctionZeroDataError,
) =>
  new ContractFunctionExecutionError(cause, {
    abi: questVoteEnforcerAbi,
    functionName: "IS_DOMAIN_OF_ID",
  });

/** The chain at the network boundary: shares count only for the Safe, on the link, on the default curve. */
const chain = (shares: bigint, getterError?: Error) =>
  ({
    readContract: async ({
      address,
      functionName,
      args = [],
    }: {
      address: Address;
      functionName: string;
      args?: readonly unknown[];
    }) => {
      if (address === ENFORCER && functionName === "IS_DOMAIN_OF_ID") {
        if (getterError) throw getterError;
        return IS_DOMAIN_OF;
      }
      if (address === MULTIVAULT && functionName === "calculateTripleId")
        return args.join() === [COLLECTION, IS_DOMAIN_OF, DAO].join()
          ? LINK
          : OTHER;
      if (address === MULTIVAULT && functionName === "getShares")
        return args.join() === [SAFE, LINK, CURVE].join() ? shares : 0n;
      throw new Error(`unexpected read ${functionName} on ${address}`);
    },
  }) as unknown as Pick<PublicClient, "readContract">;

const read = (client: Pick<PublicClient, "readContract">) =>
  readDaoLink(client, {
    enforcer: ENFORCER,
    multivault: MULTIVAULT,
    daoId: DAO,
    collectionId: COLLECTION,
    safe: SAFE,
    curveId: CURVE,
  });

describe("readDaoLink", () => {
  it("is held once the Safe has any shares on the link, on the default curve", async () => {
    expect(await read(chain(1n))).toEqual({ kind: "held", id: LINK });
  });

  it("is not held while the Safe has none, and names the link", async () => {
    expect(await read(chain(0n))).toEqual({ kind: "not-held", id: LINK });
  });

  it.each([
    [
      "reverts",
      new ContractFunctionRevertedError({
        abi: questVoteEnforcerAbi,
        data: "0x",
        functionName: "IS_DOMAIN_OF_ID",
      }),
    ],
    [
      "answers nothing",
      new ContractFunctionZeroDataError({ functionName: "IS_DOMAIN_OF_ID" }),
    ],
  ])("is not read by an enforcer whose getter %s", async (_, cause) => {
    expect(await read(chain(0n, refusedWith(cause)))).toEqual({
      kind: "not-read",
    });
  });

  it("throws when the node fails, instead of passing for an old enforcer", async () => {
    const down = new HttpRequestError({ url: "http://localhost:8545" });
    await expect(read(chain(0n, down))).rejects.toBe(down);
  });
});
