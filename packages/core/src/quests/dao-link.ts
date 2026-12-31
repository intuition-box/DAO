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
import type { LinkStatus } from "./safe-schedule";

/**
 * The link `(Intuition.box Quest, is domain of, DAO)`, the last hop of every
 * quest's path: `not-read` by an enforcer that predates the domain tree, else
 * its state for the Safe, with the predicate the enforcer reads it by. The
 * enforcer refuses a link nobody created (`LinkMissing`) and one no listed
 * admin holds (`LinkNotHeld`); the vault refuses a deposit on the first, so
 * the Safe's batch tells them apart (ADR 0189).
 */
export type DaoLink =
  | { kind: "not-read" }
  | { kind: LinkStatus; id: Hex; isDomainOfId: Hex };

/** Whether the contract itself refused the read, and not the node or the network. */
const isRefusedByContract = (error: unknown) =>
  error instanceof BaseError &&
  error.walk(
    (cause) =>
      cause instanceof ContractFunctionRevertedError ||
      cause instanceof ContractFunctionZeroDataError,
  ) !== null;

/**
 * Reads the link from the quests to the DAO: whether it exists, and whether
 * the Safe holds shares on it on the vault's default curve. The enforcer
 * refuses every vote while no listed admin does (ADRs 0150, 0154), and the
 * Safe is the only one (ADR 0139). `getShares` answers 0 for a link nobody
 * created as for one the Safe does not hold, so `isTermCreated` is read too.
 * A failed read throws, so it never passes for an old enforcer.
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
  const [isCreated, shares] = await Promise.all([
    client.readContract({
      ...vault,
      functionName: "isTermCreated",
      args: [id],
    }),
    client.readContract({
      ...vault,
      functionName: "getShares",
      args: [input.safe, id, input.curveId],
    }),
  ]);
  const kind = !isCreated ? "missing" : shares > 0n ? "held" : "created";
  return { kind, id, isDomainOfId };
}
