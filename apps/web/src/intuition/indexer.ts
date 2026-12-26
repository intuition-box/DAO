import { gqlRequest } from "@intuition-box/core/intuition/graphql";
import type { Query, QueryClient } from "@tanstack/react-query";

import { sleep } from "@/lib/misc";

const TX_EVENTS = /* GraphQL */ `
  query TxIndexed($hash: String!) {
    events(where: { transaction_hash: { _eq: $hash } }, limit: 1) {
      id
    }
  }
`;

/**
 * Resolves once the indexer has processed a transaction (its events are
 * queryable), or after `timeoutMs`. Returns whether it was seen. It asks often
 * for a minute, then now and then: the indexer limits requests.
 */
export async function waitForIndexer(
  hash: string,
  timeoutMs = 60_000,
): Promise<boolean> {
  const start = Date.now();
  let waited = 0;
  while (waited < timeoutMs) {
    try {
      const d = await gqlRequest<{ events: Array<{ id: string }> }>(TX_EVENTS, {
        hash: hash.toLowerCase(),
      });
      if (d.events.length > 0) return true;
    } catch {
      // transient indexer error: keep polling
    }
    await sleep(waited < 60_000 ? 1_500 : 15_000);
    waited = Date.now() - start;
  }
  return false;
}

/** The reads of what the visitor's wallet holds, each a list of claims with its positions. */
export const HELD = {
  queryKey: ["intuition"],
  predicate: ({ meta }: Pick<Query, "meta">) => meta?.isOwn === true,
};

/**
 * After a write: wait until the indexer has the transaction(s), then refetch
 * every graph query so the page shows the new state.
 */
export async function refreshAfterTx(
  queryClient: QueryClient,
  hashes: Array<string | undefined>,
  timeoutMs?: number,
): Promise<void> {
  const list = hashes.filter(Boolean) as string[];
  // the last transaction is indexed after the earlier ones
  if (list.length) await waitForIndexer(list[list.length - 1], timeoutMs);
  await queryClient.invalidateQueries({ queryKey: ["intuition"] });
}

/** Reads what the visitor's wallet holds again, and nothing else of the page: the indexer limits requests. */
export const readHeldAgain = (queryClient: QueryClient): Promise<void> =>
  queryClient.invalidateQueries(HELD);
