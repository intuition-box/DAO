import { useMemo } from "react";

import { supportOf } from "@intuition-box/core/dao/support";
import type { TripleWithPositions } from "@intuition-box/core/intuition/queries";
import { getAddress, isAddress, type Address } from "viem";

import { firstRelationFaces } from "@/delegation/shown-faces";
import { useQuestMembers } from "@/quests/standings";

import type { MemberItem } from "./member-view";
import { useMembershipClaims } from "./members";
import { useAccountNames } from "./use-account-names";
import { usePeople } from "./use-people";

/** The account a membership claim is about: its atom's data is the address. */
export function accountOf(claim: TripleWithPositions): Address | undefined {
  const data = claim.subject?.data;
  return data && isAddress(data) ? getAddress(data) : undefined;
}

/**
 * Everyone with a membership claim, the members and the people nominated, as
 * a view's items, with the claims behind them to stake on.
 */
export function useMemberItems(userAddress?: string) {
  const { members, isLoading, error } = useQuestMembers();
  const claims = useMembershipClaims(userAddress);
  const byAccount = useMemo(() => {
    const map = new Map<Address, TripleWithPositions>();
    // the most staked first: someone nominated twice keeps that claim
    for (const claim of claims.data?.triples ?? []) {
      const account = accountOf(claim);
      if (account && !map.has(account)) map.set(account, claim);
    }
    return map;
  }, [claims.data]);
  const accounts = useMemo(() => [...byAccount.keys()], [byAccount]);
  const people = usePeople(accounts);
  // only the faces the summaries show, not every account behind an attestation
  const faces = accounts.flatMap((account) =>
    firstRelationFaces(people.of(account).reputation.atlas),
  );
  const faceNames = useAccountNames(faces);
  const imageOf = (address: string) =>
    faceNames.imageOf(address) ?? people.imageOf(address);
  const me =
    userAddress && isAddress(userAddress) ? getAddress(userAddress) : null;

  const items: MemberItem[] = [...byAccount].map(([account, claim]) => {
    const person = people.of(account);
    const { atlas } = person.reputation;
    return {
      id: account,
      title: person.name,
      isTitleData: !people.named(account),
      tag: account === me ? "You" : undefined,
      description: "",
      // found by address, and by what others say they are good at
      keywords: [
        account,
        ...(atlas?.skills ?? []).map((skill) => skill.label),
        ...(atlas?.tools ?? []).map((tool) => tool.label),
      ].join(" "),
      stage: members.includes(account) ? "live" : "proposed",
      createdAt: claim.created_at,
      startDate: "",
      endDate: "",
      proposer: claim.creator_id,
      support: supportOf(claim),
      person,
      isReading: people.isLoading,
    };
  });

  return {
    items,
    claims: claims.data,
    imageOf,
    isLoading: isLoading || claims.isLoading,
    error: error ?? claims.error,
  };
}
