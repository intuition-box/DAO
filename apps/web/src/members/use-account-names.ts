import { useCallback, useMemo } from "react";

import { useQueryClient } from "@tanstack/react-query";
import { getAddress, isAddress } from "viem";

import { accountName, shortAddress } from "@/components/account";
import {
  intuitionKey,
  useIntuitionQuery,
} from "@/intuition/use-intuition-query";
import { widerRead } from "@/intuition/wider-read";

// The indexer keys accounts by checksummed address.
const NAMES = /* GraphQL */ `
  query AccountNames($ids: [String!]!) {
    accounts(where: { id: { _in: $ids } }) {
      id
      label
    }
  }
`;

interface AccountNames {
  accounts: Array<{ id: string; label: string | null }>;
}

const KIND = "account-names";

/**
 * The Intuition names (`zet.box`, `alice.eth`) of a set of addresses, one
 * indexer read for all of them, or none when a wider one has them. `nameOf`
 * gives the name, or the short address when the account has none.
 */
export function useAccountNames(
  addresses: ReadonlyArray<string | null | undefined>,
) {
  // the list is rebuilt each render: its content is the key
  const key = addresses
    .filter((a): a is string => !!a && isAddress(a))
    .join(",");
  const ids = useMemo(
    () =>
      key ? [...new Set(key.split(",").map((a) => getAddress(a)))].sort() : [],
    [key],
  );
  const queryClient = useQueryClient();
  const wider = () =>
    widerRead<AccountNames>(queryClient, intuitionKey(KIND), ids);
  const query = useIntuitionQuery<AccountNames>(
    [KIND, ids.join(",")],
    NAMES,
    { ids },
    {
      enabled: ids.length > 0,
      staleTime: 5 * 60_000,
      initialData: () => wider()?.data,
      initialDataUpdatedAt: () => wider()?.readAt,
      // someone new comes in: the names of the others stay while theirs is read
      placeholderData: (known) => known,
    },
  );
  const names = useMemo(() => {
    const map = new Map<string, string>();
    for (const a of query.data?.accounts ?? []) {
      const name = accountName(a.label);
      if (name && isAddress(a.id)) map.set(getAddress(a.id), name);
    }
    return map;
  }, [query.data]);

  const nameOf = useCallback(
    (address: string) =>
      (isAddress(address) ? names.get(getAddress(address)) : undefined) ??
      shortAddress(address),
    [names],
  );
  return {
    nameOf,
    hasName: (address: string) =>
      isAddress(address) && names.has(getAddress(address)),
    isLoading: query.isLoading,
  };
}
