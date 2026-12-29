import { BEST_OF } from "@intuition-box/core/quests/constants";
import {
  scoreStandings,
  type StandingsTriple,
} from "@intuition-box/core/quests/score-standings";
import { getAddress, isAddress } from "viem";

import { useCurveId } from "@/intuition/multivault";
import { useIntuitionQuery } from "@/intuition/use-intuition-query";
import { questAdmins } from "@/lib/constants";
import { MEMBERSHIP_WHERE } from "@/members/members";

export type { Standing } from "@intuition-box/core/quests/score-standings";

/**
 * Live winner split of a quest, from member votes only.
 *
 * - Members: accounts with an (account, "is member of", "intuition.box") claim
 *   that a quest admin backs with a FOR stake.
 * - One member, 100% of the vote: each member's stakes on the quest's entries
 *   (FOR and AGAINST) are normalised to sum to 1, whatever the amounts. 1 TRUST
 *   over ten entries weighs the same as 1000 TRUST on one.
 * - Entry score = Σ over members of (FOR share − AGAINST share), floored at 0.
 * - The top 3 entries share the reward in proportion to their scores.
 */

const MEMBERS = /* GraphQL */ `
  query QuestMembers($where: triples_bool_exp!, $admins: [String!]!) {
    triples(where: $where, limit: 1000) {
      subject {
        data
      }
      positions(where: { account_id: { _in: $admins }, shares: { _gt: "0" } }) {
        account_id
      }
    }
  }
`;
type MembersData = {
  triples: Array<{
    subject: { data: string | null } | null;
    positions: Array<{ account_id: string }>;
  }>;
};

const STANDINGS = /* GraphQL */ `
  query ClaimStandings(
    $where: triples_bool_exp!
    $members: [String!]!
    $curveId: numeric!
  ) {
    triples(where: $where, limit: 250) {
      term_id
      subject {
        term_id
        label
      }
      term {
        vaults(where: { curve_id: { _eq: $curveId } }) {
          current_share_price
        }
      }
      counter_term {
        vaults(where: { curve_id: { _eq: $curveId } }) {
          current_share_price
        }
      }
      positions(
        where: {
          account_id: { _in: $members }
          curve_id: { _eq: $curveId }
          shares: { _gt: "0" }
        }
      ) {
        account_id
        shares
      }
      counter_positions(
        where: {
          account_id: { _in: $members }
          curve_id: { _eq: $curveId }
          shares: { _gt: "0" }
        }
      ) {
        account_id
        shares
      }
    }
  }
`;
type StandingsData = { triples: StandingsTriple[] };

export function useQuestMembers() {
  const admins = questAdmins()
    .filter((a) => isAddress(a))
    .map((a) => getAddress(a));
  const q = useIntuitionQuery<
    MembersData,
    { where: unknown; admins: string[] }
  >(
    ["quest-members"],
    MEMBERS,
    {
      where: MEMBERSHIP_WHERE,
      admins,
    },
    { enabled: admins.length > 0, live: true },
  );
  const members = [
    ...new Set(
      (q.data?.triples ?? [])
        .filter(
          (t) =>
            t.positions.length > 0 &&
            t.subject?.data &&
            isAddress(t.subject.data),
        )
        .map((t) => getAddress(t.subject!.data!)),
    ),
  ];
  return {
    members,
    isLoading: admins.length > 0 && q.isLoading,
    error: q.error,
  };
}

/** A quest's standings: the members' vote on its entries. */
export function useQuestStandings(questId: string | undefined) {
  return useClaimStandings(
    ["quest-standings"],
    questId
      ? {
          object_id: { _eq: questId },
          predicate: { label: { _eq: BEST_OF } },
        }
      : undefined,
  );
}

/**
 * The members' vote on any list of claims, scored as a quest's entries are:
 * `where` picks the claims, and nothing is read while it is undefined.
 */
export function useClaimStandings(
  key: readonly unknown[],
  where: Record<string, unknown> | undefined,
) {
  const curveId = useCurveId();
  const {
    members,
    isLoading: loadingMembers,
    error: membersError,
  } = useQuestMembers();

  const q = useIntuitionQuery<
    StandingsData,
    { where: Record<string, unknown>; members: string[]; curveId: string }
  >(
    key,
    STANDINGS,
    { where: where ?? {}, members, curveId },
    { enabled: !!where && !loadingMembers, live: true },
  );

  const { standings, totals } = scoreStandings(q.data?.triples ?? []);

  return {
    standings,
    /** the entries' triples with the members' positions, as scored */
    triples: q.data?.triples ?? [],
    members,
    /** members who voted on at least one entry of this quest */
    memberVoters: [...totals.values()].filter((v) => v > 0).length,
    isLoading: loadingMembers || (!!where && q.isLoading),
    error: membersError || q.error,
  };
}

/** The members' vote on a list of claims, and who the members are. */
export type ClaimStandings = ReturnType<typeof useClaimStandings>;
