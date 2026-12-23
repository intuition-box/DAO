import type { Hex } from "viem";

import {
  MAX_PATH_HOPS,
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
 * Whether a link on `domainId` covers `questId`: the domain is the DAO, the
 * collection or the quest itself, as the enforcer's `_validateDomain` decides
 * once the quest is in the collection.
 */
export function coversQuest(
  levels: DomainLevels,
  domainId: Hex,
  questId: Hex,
): boolean {
  return depthOf(levels, domainId) < QUEST_DEPTH || same(domainId, questId);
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
