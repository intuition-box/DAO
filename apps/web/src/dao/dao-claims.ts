import { useCallback } from "react";

import {
  DAO_CLAIMS,
  DAO_LABEL,
  daoClaimsWhere,
  type DaoClaimKind,
} from "@intuition-box/core/dao/claims";
import { findCanonicalAtomByLabel } from "@intuition-box/core/intuition/atoms";
import {
  GET_TRIPLES_WITH_POSITIONS,
  positionsAddress,
  type GetTriplesWithPositionsData,
  type GetTriplesWithPositionsVars,
} from "@intuition-box/core/intuition/queries";
import type { Hex } from "viem";

import { hashDataToIPFS } from "@/intuition/ipfs-utils";
import { useCurveId, useMultivault } from "@/intuition/multivault";
import { useIntuitionQuery } from "@/intuition/use-intuition-query";
import { useClaimStandings } from "@/quests/standings";
import { QUEST_TRIPLES_ORDER_BY } from "@/quests/use-quest-triples";

/** The claims of one kind with their stakes (and the visitor's own positions), for voting. */
export function useDaoClaims(kind: DaoClaimKind, userAddress?: string) {
  const curveId = useCurveId();
  return useIntuitionQuery<
    GetTriplesWithPositionsData,
    GetTriplesWithPositionsVars
  >(
    ["dao-claims", kind],
    GET_TRIPLES_WITH_POSITIONS,
    {
      where: daoClaimsWhere(kind),
      address: positionsAddress(userAddress),
      curveId,
      limit: 250, // the indexer returns at most 250 rows
      orderBy: QUEST_TRIPLES_ORDER_BY,
    },
    { live: true },
  );
}

/** The members' vote on the claims of one kind, one member one vote. */
export function useDaoStandings(kind: DaoClaimKind) {
  const standings = useClaimStandings(
    ["dao-standings", kind],
    daoClaimsWhere(kind),
  );
  return { ...standings, memberCount: standings.members.length };
}

/** Existing atom for a label, or a newly pinned Thing to create. */
async function labelUri(label: string): Promise<{ id?: Hex; uri?: string }> {
  const atom = await findCanonicalAtomByLabel(label);
  if (atom) return { id: atom.term_id as Hex };
  return { uri: (await hashDataToIPFS({ name: label })).ipfsHash };
}

/**
 * Anyone: claims (item, predicate, intuition.box) and stakes FOR on it.
 * - The item is pinned with its name and description, then created as an atom
 *   when it is new (one transaction, with the predicate and the DAO's atom
 *   when those are missing too).
 * - New claim: one createTriples transaction paying the fee + `stake`; the
 *   excess is deposited on the FOR side.
 * - Existing claim: a FOR deposit of `stake`.
 */
export function useProposeClaim(kind: DaoClaimKind) {
  const { ensureAtoms, ensureTriples, deposit } = useMultivault();
  return useCallback(
    async (item: { name: string; description: string }, stake: bigint) => {
      const [thing, pred, org] = await Promise.all([
        hashDataToIPFS({
          name: item.name.trim(),
          description: item.description.trim(),
        }),
        labelUri(DAO_CLAIMS[kind].predicates[0]),
        labelUri(DAO_LABEL),
      ]);
      const uris = [thing.ipfsHash, pred.uri, org.uri].filter(
        Boolean,
      ) as string[];
      const atoms = await ensureAtoms(uris);
      const ids = atoms.ids;
      let i = 0;
      const itemId = ids[i++];
      const predId = pred.id ?? ids[i++];
      const orgId = org.id ?? ids[i++];
      const res = await ensureTriples(
        [{ subjectId: itemId, predicateId: predId, objectId: orgId }],
        { stake },
      );
      const tripleId = res.ids[0];
      const created = res.created.includes(tripleId);
      let hash: Hex | undefined = res.hash ?? atoms.hash;
      if (!created && stake > 0n) hash = (await deposit(tripleId, stake)).hash;
      return { tripleId, created, hash };
    },
    [kind, ensureAtoms, ensureTriples, deposit],
  );
}

import { formatAmount, formatDate } from '../components/amount';

// 使用 formatAmount 和 formatDate 格式化金额和日期

import { formatAmount } from '../components/amount';

// 在需要格式化金额的地方使用 formatAmount
const formattedAmount = formatAmount(1234.56);
