import type { GetTriplesWithPositionsData } from "@intuition-box/core/intuition/queries";
import type { Standing } from "@intuition-box/core/quests/score-standings";

import type { RowStats } from "./stake-distribution";

/**
 * The perspectives a vote list can be read from, and the ranking each one
 * gives it: the order of the claims and the percentage shown on each.
 */

export type Perspective = "global" | "members" | "mine";

export const PERSPECTIVES: { value: Perspective; label: string }[] = [
  { value: "global", label: "Global" },
  { value: "members", label: "Intuition Box members" },
  { value: "mine", label: "My current vote" },
];

export const isPerspective = (value: unknown): value is Perspective =>
  PERSPECTIVES.some((p) => p.value === value);

export type Ranking = {
  key: string;
  order: string[];
  stats?: Map<string, RowStats>;
  preset?: Record<string, number>;
};

type Triple = GetTriplesWithPositionsData["triples"][number];

/** Percentages with 2 decimals, rounded toward 0 so the total never exceeds 100. */
export const pct = (x: number) => Math.trunc(x * 10000) / 100;

const assets = (side: Triple["term"]) =>
  BigInt(side?.vaults[0]?.total_assets ?? "0");
const net = (t: Triple) => assets(t.term) - assets(t.counter_term);

/**
 * Everyone's stakes: the claims by net stake (FOR minus AGAINST), each with its
 * net stake as a share of all the stake on the list.
 */
export function globalRanking(triples: readonly Triple[]): Ranking {
  const order = [...triples]
    .sort((a, b) => (net(b) > net(a) ? 1 : net(b) < net(a) ? -1 : 0))
    .map((t) => t.term_id);
  const all = triples.reduce(
    (sum, t) => sum + assets(t.term) + assets(t.counter_term),
    0n,
  );
  const preset =
    all > 0n
      ? Object.fromEntries(
          triples
            .filter((t) => net(t) !== 0n)
            .map((t) => [
              t.term_id,
              pct(Number((net(t) * 1_000_000n) / all) / 1_000_000),
            ]),
        )
      : {};
  return { key: "global", order, preset };
}

/**
 * The members' vote, one member one vote: the claims by their score, each with
 * the members' stakes on it and the average share of a member's vote it got.
 * No percentage while the members' positions are loading.
 */
export function membersRanking(members: {
  standings: readonly Standing[];
  memberVoters: number;
  isLoading: boolean;
}): Ranking {
  const voters = members.memberVoters;
  return {
    key: "members",
    order: members.standings.map((s) => s.tripleId),
    stats: new Map<string, RowStats>(
      members.standings.map((s) => [
        s.tripleId,
        {
          tvlFor: s.memberFor,
          tvlAgainst: s.memberAgainst,
          numFor: s.membersFor,
          numAgainst: s.membersAgainst,
        },
      ]),
    ),
    preset:
      members.isLoading || !voters
        ? undefined
        : Object.fromEntries(
            members.standings
              .filter((s) => s.net !== 0)
              .map((s) => [s.tripleId, pct(s.net / voters)]),
          ),
  };
}

/** The visitor's own vote: the list's own order, the sliders from their positions. */
export const MINE: Ranking = { key: "mine", order: [] };
