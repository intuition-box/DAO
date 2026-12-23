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
 * hop a link a listed admin holds shares on. 13579 still runs the enforcer on
 * the quests (ADR 0163); that one reads no path, and the app gives it one all
 * the same (ADR 0157).
 */

type Reads = Pick<PublicClient, "readContract">;

/**
 * The `is domain of` predicate of the chain's enforcer, or null where it is
 * the enforcer on the quests, whose `IS_DOMAIN_OF_ID()` reverts with no data
 * (read on 13579 and on 1155's v2 proxy on 2026-12-23). Any other failure is
 * rethrown: a guess would give the vote a wrong path and wrong hop admins.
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
 * Whether the chain's enforcer reads the domain tree, so the app signs its
 * 224-byte terms there and the shorter ones elsewhere (ADR 0159). Read at
 * each signature (ADR 0162): 1155's new proxy reads the tree once the manifest
 * names it, and 13579's enforcer does not, so the read can go once every
 * enforcer the app names reads it (ADR 0163).
 */
export async function readsDomainTree(
  client: Reads,
  config: QuestVoteEnforcerConfig,
): Promise<boolean> {
  return (await readIsDomainOf(client, config)) !== null;
}

/**
 * The path of a vote on `questId` and the admin of each hop. A quest hangs
 * from the quests, which hang from the DAO (ADR 0134). On the enforcer on the
 * domain tree, each hop takes the first admin of `admins` the enforcer lists
 * who holds shares on its link, on the default curve; where none holds it,
 * the hop still names a listed admin, or the first given, so the enforcer
 * refuses the link by name (`LinkMissing`, `LinkNotHeld`) and the app shows
 * why rather than guess. On the enforcer on the quests, which reads past the
 * path (ADR 0157), the path ends at the deployment's DAO, or at the quests
 * where it names none, and every hop names the first listed admin, unread.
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
): Promise<DomainPath> {
  const enforcer = { address: config.enforcer, abi: questVoteEnforcerAbi };
  const [isDomainOfId, listing] = await Promise.all([
    readIsDomainOf(client, config),
    Promise.all(
      admins.map((admin) =>
        client.readContract({
          ...enforcer,
          functionName: "isAdmin",
          args: [admin],
        }),
      ),
    ),
  ]);
  const listed = admins.filter((_, i) => listing[i]);
  const fallback = listed[0] ?? admins[0] ?? zeroAddress;
  if (isDomainOfId === null) {
    // the enforcer on the quests ignores the path (ADR 0157): each hop names the first listed admin, with no share read
    const path = config.daoId
      ? [config.collectionId, config.daoId]
      : [config.collectionId];
    return { path, hopAdmins: path.map(() => fallback) };
  }
  const vault = { address: config.multivault, abi: multivaultV2Abi } as const;
  const [daoId, subdomainOfId, { defaultCurveId }] = await Promise.all([
    client.readContract({ ...enforcer, functionName: "DAO_ID" }),
    client.readContract({ ...enforcer, functionName: "SUBDOMAIN_OF_ID" }),
    client.readContract({ ...vault, functionName: "getBondingCurveConfig" }),
  ]);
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
