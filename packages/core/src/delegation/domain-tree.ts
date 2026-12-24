import { zeroAddress, type Address, type Hex, type PublicClient } from "viem";

import { multivaultV2Abi } from "../intuition/abi";
import {
  questVoteEnforcerAbi,
  type DomainPath,
  type QuestVoteEnforcerConfig,
} from "./quest-vote-enforcer";

/**
 * The DAO's tree as `QuestVoteEnforcer` reads it (spec/plan/graph-domains.md,
 * ADRs 0150, 0154): the path one vote walks from its quest up to the DAO, each
 * hop a link a listed admin holds shares on. The app speaks to v3 only (ADR
 * 0168), so it reads the tree's settings on the enforcer the manifest names.
 */

type Reads = Pick<PublicClient, "readContract">;

/**
 * The path of a vote on `questId` and the admin of each hop. A quest hangs
 * from the quests, which hang from the DAO (ADR 0134). Each hop takes the
 * first admin of `admins` the enforcer lists who holds shares on its link, on
 * the default curve; where none holds it, the hop still names a listed admin,
 * or the first given, so the enforcer refuses the link by name
 * (`LinkMissing`, `LinkNotHeld`) and the app shows why rather than guess. A
 * failed read throws, an enforcer without the tree's settings included: a
 * guess would give the vote a wrong path and wrong hop admins.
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
  const vault = { address: config.multivault, abi: multivaultV2Abi } as const;
  const [isDomainOfId, daoId, subdomainOfId, { defaultCurveId }, listing] =
    await Promise.all([
      client.readContract({ ...enforcer, functionName: "IS_DOMAIN_OF_ID" }),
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
    ]);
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
