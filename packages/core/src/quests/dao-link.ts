import {
  BaseError,
  ContractFunctionRevertedError,
  ContractFunctionZeroDataError,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";

import { questVoteEnforcerAbi } from "../delegation/quest-vote-enforcer";
import { multivaultV2Abi } from "../intuition/abi";

/**
 * The link `(Intuition.box Quest, is domain of, DAO)`, the last hop of every
 * quest's path: `not-read` by an enforcer that predates the domain tree, else
 * `held` or `not-held` by the Safe, as the enforcer's `LinkNotHeld` tells them
 * apart.
 */
export type DaoLink =
  | { kind: "not-read" }
  | { kind: "held" | "not-held"; id: Hex };

/** Whether the contract itself refused the read, and not the node or the network. */
const isRefusedByContract = (error: unknown) =>
  error instanceof BaseError &&
  error.walk(
    (cause) =>
      cause instanceof ContractFunctionRevertedError ||
      cause instanceof ContractFunctionZeroDataError,
  ) !== null;

/**
 * Reads whether the Safe holds shares on the link from the quests to the DAO,
 * on the vault's default curve. The enforcer refuses every vote while no
 * listed admin does (ADRs 0150, 0154), and the Safe is the only one (ADR
 * 0139). A failed read throws, so it never passes for an old enforcer.
 */
export async function readDaoLink(
  client: Pick<PublicClient, "readContract">,
  input: {
    enforcer: Address;
    multivault: Address;
    daoId: Hex;
    collectionId: Hex;
    safe: Address;
    curveId: bigint;
  },
): Promise<DaoLink> {
  const isDomainOfId = await client
    .readContract({
      address: input.enforcer,
      abi: questVoteEnforcerAbi,
      functionName: "IS_DOMAIN_OF_ID",
    })
    .catch((error: unknown) => {
      if (isRefusedByContract(error)) return null;
      throw error;
    });
  if (isDomainOfId === null) return { kind: "not-read" };

  const vault = { address: input.multivault, abi: multivaultV2Abi } as const;
  const id = await client.readContract({
    ...vault,
    functionName: "calculateTripleId",
    args: [input.collectionId, isDomainOfId, input.daoId],
  });
  const shares = await client.readContract({
    ...vault,
    functionName: "getShares",
    args: [input.safe, id, input.curveId],
  });
  return { kind: shares > 0n ? "held" : "not-held", id };
}
