import {
  useMutation,
  useMutationState,
  useQueryClient,
} from "@tanstack/react-query";
import type { Hex } from "viem";

import { waitForIndexer } from "@/intuition/indexer";
import { useMultivault } from "@/intuition/multivault";

import type { HeldShares } from "./plan-vote";
import { untilShown } from "./until-shown";

/** A transaction that changes what a wallet holds. */
export interface SentStake {
  hash: Hex;
  /** The terms it stakes on, or redeems from, and what the page said was held on each. */
  before: readonly HeldShares[];
}

/** With the wallet that sent it: another account has nothing to wait for. */
interface FollowedStake extends SentStake {
  by: Hex | undefined;
}

const SENT_STAKE = ["sent-stake"];
// only `follow` has this key
const followed = ({ state }: { state: { variables?: unknown } }) =>
  state.variables as FollowedStake;

/**
 * What a wallet has sent and the page doesn't show yet. The page shows what the
 * indexer has, a few seconds after the chain, and longer when the indexer is
 * slow or can't be reached. Until then what it says is held is old, and the
 * same stake would be offered again. The query client keeps it, so it holds on
 * every page that shows the claim, and after leaving the one it was sent from.
 */
export function useCatchUp() {
  const queryClient = useQueryClient();
  // the account is the one that signs, not the page's: two pages can write it in
  // two ways, and a page can be behind the wallet
  const { address, settle } = useMultivault();

  const { mutate } = useMutation({
    mutationKey: SENT_STAKE,
    // pending until the page has read what it changed, or it can't land any more
    mutationFn: async ({ hash, before }: FollowedStake) => {
      const outcome = await settle(hash);
      if (outcome.kind !== "landed") return;
      await waitForIndexer(outcome.hash, Infinity);
      await untilShown(queryClient, before);
    },
  });

  const sent = useMutationState({
    filters: { mutationKey: SENT_STAKE, status: "pending" },
    select: followed,
  });
  const behind: ReadonlySet<string> = new Set(
    sent.flatMap(({ by, before }) =>
      by === address ? before.map(({ termId }) => termId) : [],
    ),
  );

  return {
    /** The terms it changes the stake on, which the page still shows as it was. */
    behind,
    /** Call it as soon as something is sent. */
    follow: (stake: SentStake) => mutate({ ...stake, by: address }),
    /** Call it when whoever sent it has read that it changed nothing. */
    unfollow: (hash: Hex) => {
      const all = queryClient.getMutationCache();
      const stake = all.find({
        mutationKey: SENT_STAKE,
        predicate: (one) => followed(one).hash === hash,
      });
      if (stake) all.remove(stake);
    },
  };
}
