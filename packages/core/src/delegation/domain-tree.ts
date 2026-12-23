import { zeroAddress, type Address, type Hex, type PublicClient } from "viem";

import { multivaultV2Abi } from "../intuition/abi";
import {
  questVoteEnforcerAbi,
  type DomainPath,
  type QuestVoteEnforcerConfig,
} from "./quest-vote-enforcer";
import { isEmptyRevert } from "./vote";

/**
 * The DAO's tree as `QuestVoteEnforcer` reads it (spec/plan/graph-domains.md,
 * ADRs 0150, 0154): the path one vote walks from its quest up to the DAO, each
 * hop a link a listed admin holds shares on. A chain runs the enforcer on the
 * quests until the Safe upgrades its proxy (ADR 0120); that one reads no path.
 */

type Reads = Pick<PublicClient, "readContract">;

/**
 * The `is domain of` predicate of the chain's enforcer, or null where the
 * proxy runs the enforcer on the quests, whose `IS_DOMAIN_OF_ID()` reverts
 * with no data (read on 1155 on 2026-12-23). Any other failure is rethrown:
 * args encoded for the wrong enforcer would revert every vote.
 */
async function readIsDomainOf(
  client: Reads,
  config: QuestVoteEnforcerConfig,
): Promise<Hex | null> {
  try {
    return await client.readContract({
      address: config.enforcer,
      abi: questVoteEnforcerAbi,
      functionName: "IS_DOMAIN_OF_ID",
    });
  } catch (error) {
    if (isEmptyRevert(error)) return null;
    throw error;
  }
}

/**
 * The path of a vote on `questId` and the admin of each hop, or undefined
 * where the chain's enforcer reads none. A quest hangs from the quests, which
 * hang from the DAO (ADR 0134). Each hop takes the first admin of `admins` the
 * enforcer lists who holds shares on its link, on the default curve; where
 * none holds it, the hop still names a listed admin, or the first given, so
 * the enforcer refuses the link by name (`LinkMissing`, `LinkNotHeld`) and the
 * app shows why rather than guess.
 */
export async function readVotePath(
  client: Reads,
  {
    config,
    questId,
    admins,
  }: {
    config: QuestVoteEnforcerConfig;
    questId: Hex;
    admins: readonly Address[];
  },
): Promise<DomainPath | undefined> {
  const isDomainOfId = await readIsDomainOf(client, config);
  if (isDomainOfId === null) return undefined;
  const enforcer = { address: config.enforcer, abi: questVoteEnforcerAbi };
  const vault = { address: config.multivault, abi: multivaultV2Abi } as const;
  const [daoId, subdomainOfId, { defaultCurveId }, listing] = await Promise.all(
    [
      client.readContract({ ...enforcer, functionName: "DAO_ID" }),
      client.readContract({ ...enforcer, functionName: "SUBDOMAIN_OF_ID" }),
      client.readContract({ ...vault, functionName: "getBondingCurveConfig" }),
      Promise.all(
        admins.map((admin) =>
          client.readContract({
            ...enforcer,
            functionName: "isAdmin",
            args: [admin],
          }),
        ),
      ),
    ],
  );
  const listed = admins.filter((_, i) => listing[i]);
  const fallback = listed[0] ?? admins[0] ?? zeroAddress;
  const path: Hex[] = [config.collectionId, daoId];
  const hopAdmins = await Promise.all(
    path.map(async (parentId, i) => {
      const childId = i === 0 ? questId : path[i - 1];
      // the enforcer's rule: `is domain of` hangs a domain from the DAO, `is subdomain of` any lower one
      const predicateId = parentId === daoId ? isDomainOfId : subdomainOfId;
      const linkId = await client.readContract({
        ...vault,
        functionName: "calculateTripleId",
        args: [childId, predicateId, parentId],
      });
      const shares = await Promise.all(
        listed.map((admin) =>
          client.readContract({
            ...vault,
            functionName: "getShares",
            args: [admin, linkId, defaultCurveId],
          }),
        ),
      );
      return listed.find((_, j) => shares[j] > 0n) ?? fallback;
    }),
  );
  return { path, hopAdmins };
}
