import { useCallback, useMemo } from "react";

import { atlasAccounts } from "@intuition-box/core/delegation/atlas-signals";
import { getAddress, type Address } from "viem";

import { accountName } from "@/components/account";
import { useDelegateCandidates } from "@/delegation/use-delegate-candidates";
import {
  useDelegateReputation,
  type DelegateReputation,
} from "@/delegation/use-delegate-reputation";
import { useQuestMembers } from "@/quests/standings";

import { useAccountNames } from "./use-account-names";

/** What the lists and the cards of people show of each. */
export type Person = {
  account: Address;
  name: string;
  /** The profile image configured for their name, when they have one. */
  image: string | null;
  member: boolean;
  /** Quests the account voted on; undefined while the votes aren't read, or when they can't be. */
  quests?: number;
  reputation: DelegateReputation;
};

/**
 * Everything a list of people needs, read once for the whole list
 * (ADR 0084): the reads the onboarding's choice makes (candidates for the
 * votes and Atlas labels, the reputation for Atlas and the voices carried,
 * the Intuition names), shared through their query cache.
 */
export function usePeople(accounts: readonly Address[]) {
  const { members } = useQuestMembers();
  const {
    candidates,
    hasVotes,
    isLoading: loadingVotes,
  } = useDelegateCandidates();
  const memberKey = members.join(",");
  // stable while the member list is: the reputation's counts derive from it
  const isMember = useCallback(
    (a: string) => members.some((m) => m.toLowerCase() === a.toLowerCase()),
    // the member list is rebuilt each render; its content is the key
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [memberKey],
  );
  const reputation = useDelegateReputation({ delegates: accounts, isMember });
  const attesters = accounts.flatMap((account) => {
    const { atlas } = reputation.of(account);
    return atlas ? atlasAccounts(atlas) : [];
  });
  const names = useAccountNames([...accounts, ...attesters]);
  const known = useMemo(
    () => new Map(candidates.map((c) => [c.account, c])),
    [candidates],
  );

  const of = (address: Address): Person => {
    const account = getAddress(address);
    const candidate = known.get(account);
    return {
      account,
      name: accountName(candidate?.label) ?? names.nameOf(account),
      image: names.imageOf(account),
      member: isMember(account),
      quests: hasVotes ? (candidate?.quests ?? 0) : undefined,
      reputation: reputation.of(account),
    };
  };
  /** The account has an Atlas or Intuition name; otherwise its `name` is its short address. */
  const named = (address: Address) =>
    !!accountName(known.get(getAddress(address))?.label) ||
    names.hasName(address);
  return {
    of,
    named,
    imageOf: names.imageOf,
    memberCount: members.length,
    /** Whether the Intuition names are still being read. */
    isNaming: names.isLoading,
    /** Whether the votes or what others say are still being read. */
    isLoading: loadingVotes || reputation.isLoading,
  };
}
