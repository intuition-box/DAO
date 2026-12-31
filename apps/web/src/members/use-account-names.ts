import { useCallback, useMemo } from "react";

import { useQueryClient } from "@tanstack/react-query";
import { getAddress, isAddress } from "viem";

import { accountName, shortAddress } from "@/components/account";
import {
  intuitionKey,
  useIntuitionQuery,
} from "@/intuition/use-intuition-query";
import { widerRead } from "@/intuition/wider-read";

import { accountImageOf } from "./account-image";

// The indexer keys accounts by checksummed address.
const NAMES = /* GraphQL */ `
  query AccountNames($ids: [String!]!) {
    accounts(where: { id: { _in: $ids } }) {
      id
      label
      image
      cached_image {
        safe
      }
    }
  }
`;

interface AccountNames {
  accounts: Array<{
    id: string;
    label: string | null;
    image: string | null;
    cached_image: { safe: boolean | null } | null;
  }>;
}

const KIND = "account-names";

/**
 * The Intuition names (`zet.box`, `alice.eth`) and profile images of a set of
 * addresses, one indexer read for all of them, or none when a wider one has
 * them. `nameOf` gives the name, or the short address when the account has
 * none. `imageOf` gives the trusted, safe image configured for its name
 * (TNS or ENS), or null when it has none.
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

  const images = useMemo(() => {
    const map = new Map<string, string>();
    for (const a of query.data?.accounts ?? []) {
      const image = accountImageOf(a);
      if (image && isAddress(a.id)) map.set(getAddress(a.id), image);
    }
    return map;
  }, [query.data]);

  const nameOf = useCallback(
    (address: string) =>
      (isAddress(address) ? names.get(getAddress(address)) : undefined) ??
      shortAddress(address),
    [names],
  );
  const imageOf = useCallback(
    (address: string) =>
      (isAddress(address) ? images.get(getAddress(address)) : undefined) ??
      null,
    [images],
  );
  return {
    nameOf,
    imageOf,
    hasName: (address: string) =>
      isAddress(address) && names.has(getAddress(address)),
    isLoading: query.isLoading,
  };
}
