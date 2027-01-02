import type { Hex } from "viem";

import {
  MAX_PATH_HOPS,
  type DomainPath,
  type EnforcerTerms,
  type QuestVoteEnforcerConfig,
} from "./quest-vote-enforcer";

/**
 * A delegation's domain (spec/CONTEXT.md "Domain", ADRs 0031, 0112), as
 * `QuestVoteEnforcer` checks it: the DAO, the quests collection (the
 * `Intuition.box Quest` atom) or one quest. The DAO and the collection are
 * term ids the deployment fixes; no level comes from a triple, since anyone
 * can create one.
 */

/** The levels a deployment fixes; `daoId` is null where it has no DAO level. */
export type DomainLevels = Pick<
  QuestVoteEnforcerConfig,
  "daoId" | "collectionId"
>;

/** A domain's depth (ADR 0112): the DAO, the collection, one quest. */
const DAO_DEPTH = 0;
const COLLECTION_DEPTH = 1;
const QUEST_DEPTH = 2;

const same = (a: Hex, b: Hex) => a.toLowerCase() === b.toLowerCase();

/**
 * The depth of `domainId`. Any term but the DAO and the collection is one
 * quest: the app cannot tell a quest from another atom without a read, and a
 * link on a term that is no quest covers nothing. Without a DAO level, the
 * DAO's id is such a term.
 */
function depthOf({ daoId, collectionId }: DomainLevels, domainId: Hex): number {
  if (daoId !== null && same(domainId, daoId)) return DAO_DEPTH;
  if (same(domainId, collectionId)) return COLLECTION_DEPTH;
  return QUEST_DEPTH;
}

/**
 * Whether a link on `domainId`, signed at `maxDepth`, reaches `questId`: its
 * domain is the quest or lies on the vote's path, at most `maxDepth` levels
 * above it, as the enforcer's `_depthOf` counts (ADR 0153). A link past it
 * reverts `SessionTooDeep`, and with it every other voice of the same call,
 * so the vote's plan leaves its voice out (ADR 0194).
 */
export function reachesQuest(
  { domainId, maxDepth }: Pick<EnforcerTerms, "domainId" | "maxDepth">,
  questId: Hex,
  { path }: DomainPath,
): boolean {
  const levels = [questId, ...path].findIndex((id) => same(id, domainId));
  return levels >= 0 && BigInt(levels) <= maxDepth;
}

/**
 * Whether a relay on `domainId` keeps or narrows its parent's `parentId`: the
 * same domain, or a deeper one (the DAO to the collection or one quest, the
 * collection to one quest). One quest never becomes another. Each link checks
 * its own domain, so the enforcer refuses a wider relay wherever its parent
 * is refused; the app never signs one.
 */
export function keepsOrNarrows(
  levels: DomainLevels,
  parentId: Hex,
  domainId: Hex,
): boolean {
  return (
    same(parentId, domainId) ||
    depthOf(levels, domainId) > depthOf(levels, parentId)
  );
}

/**
 * The depth the app signs on a link on `domainId`, until members choose one
 * (ADR 0159): `MAX_PATH_HOPS` on the DAO and on the collection, so a link on
 * every quest also reaches what is filed under the quests, and 0 on one
 * quest, that quest alone.
 */
export function maxDepthFor(levels: DomainLevels, domainId: Hex): bigint {
  return depthOf(levels, domainId) === QUEST_DEPTH ? 0n : BigInt(MAX_PATH_HOPS);
}

/**
 * The domain a relay of a voice on `domainId` is signed on: the voice's own,
 * or the quests when the voice was given on the DAO. The app never signs a
 * delegation or a relay on the DAO (ADR 0155), and the quests are the one
 * domain under it the app delegates on (ADR 0193).
 */
export function relayDomain(levels: DomainLevels, domainId: Hex): Hex {
  return depthOf(levels, domainId) === DAO_DEPTH
    ? levels.collectionId
    : domainId;
}
