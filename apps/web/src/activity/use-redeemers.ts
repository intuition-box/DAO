import { useMemo } from "react";

import {
  readRedemptions,
  type Redemption,
} from "@intuition-box/core/delegation/delegated-votes";
import {
  deriveManagers,
  type ManagerOf,
} from "@intuition-box/core/delegation/manager-attribution";
import { delegationClient } from "@intuition-box/core/delegation/rpc-client";
import { keepPreviousData, useQueries, useQuery } from "@tanstack/react-query";
import { getAddress, type Address, type Hex } from "viem";

import {
  DELEGATION_CHAIN_ID,
  DELEGATION_KEY,
} from "@/delegation/use-delegation-env";

const NO_MANAGERS: ManagerOf[] = [];

/**
 * Who redeemed each voting-account deposit of the feed (ADR 0020,
 * spec/plan/delegation-account.md "Reading and attribution"): transaction hash
 * (lowercase) → its canonical `RedeemedDelegation` logs. The reads of one load
 * go out together and are folded into one JSON-RPC batch by the delegation
 * client; a hash is read once and kept, so the feed's polls add none, and one
 * that fails leaves its hash out so its cast block reads "A delegate"
 * (ADR 0025).
 */
export function useRedemptions(
  hashes: readonly Hex[],
): Record<string, Redemption[]> {
  const results = useQueries({
    queries: hashes.map((hash) => ({
      queryKey: [...DELEGATION_KEY, "redemptions", hash],
      queryFn: async () => {
        const logs = (await readRedemptions(delegationClient(), [hash]))[hash];
        if (!logs) throw new Error(`Could not read the receipt of ${hash}`); // left out of the result, retried once
        return logs;
      },
      staleTime: Infinity,
      retry: 1,
      refetchOnWindowFocus: false,
    })),
  });
  const redemptions: Record<string, Redemption[]> = {};
  results.forEach((r, i) => {
    if (r.data) redemptions[hashes[i]] = r.data;
  });
  return redemptions;
}

/**
 * The DAs v1..`MANAGER_VERSIONS` of `wallets`, derived once per unique set
 * (pure CREATE2 math, no network read) so `signalCast` and `castByOf` can tell
 * an owner's own DA vote apart and credit a delegate's DA to its wallet.
 */
export function useManagers(wallets: readonly Address[]): ManagerOf[] {
  const unique = useMemo(
    () =>
      [...new Set(wallets.map((w) => getAddress(w)))].sort((a, b) =>
        a.localeCompare(b),
      ),
    [wallets],
  );
  const { data } = useQuery({
    queryKey: [...DELEGATION_KEY, "managers", unique],
    queryFn: () => deriveManagers(DELEGATION_CHAIN_ID, unique),
    enabled: unique.length > 0,
    placeholderData: keepPreviousData,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });
  return data ?? NO_MANAGERS;
}
