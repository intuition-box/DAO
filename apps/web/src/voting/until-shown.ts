import {
  sharesOf,
  type GetTriplesWithPositionsData,
} from "@intuition-box/core/intuition/queries";
import type { Query, QueryClient } from "@tanstack/react-query";

import { HELD, readHeldAgain } from "@/intuition/indexer";
import { sleep } from "@/lib/misc";

import type { HeldShares } from "./plan-vote";

/** After how many seconds what couldn't be read is read again: the indexer limits requests. */
const READ_AGAIN_S = 15;

/**
 * Reads the page again after a transaction the indexer has, and resolves once
 * it shows what that changed. A list whose read fails, or takes its time, still
 * says what was held `before` on a term: it is read again now and then, unless
 * a live update brings the new stake first.
 */
export async function untilShown(
  queryClient: QueryClient,
  before: readonly HeldShares[],
): Promise<void> {
  // every read of what is held has this shape
  const claimsOf = ({ state }: Query) =>
    (state.data as GetTriplesWithPositionsData | undefined)?.triples;
  const isAsBefore = (list: Query) =>
    before.some(({ termId, shares }) =>
      claimsOf(list)?.some(
        (claim) =>
          (claim.term_id === termId && sharesOf(claim.positions) === shares) ||
          (claim.counter_term_id === termId &&
            sharesOf(claim.counter_positions) === shares),
      ),
    );
  const isOld = (list: Query) => {
    const isAsked = list.state.fetchStatus !== "idle";
    if (!claimsOf(list)) return isAsked;
    // one that was read is right, even as before: a stake can be taken back since
    return isAsBefore(list) && (isAsked || list.state.fetchFailureCount > 0);
  };

  // a first read on its way answers from before, and wouldn't be asked again
  await queryClient.cancelQueries(HELD);
  void queryClient.invalidateQueries({ queryKey: ["intuition"] });
  const lists = queryClient.getQueryCache();
  for (
    let second = 1;
    lists.findAll({ ...HELD, type: "active" }).some(isOld);
    second++
  ) {
    await sleep(1_000);
    if (second % READ_AGAIN_S === 0) void readHeldAgain(queryClient);
  }
  // whoever comes back to a page they left reads it anew
  queryClient.removeQueries({
    ...HELD,
    type: "inactive",
    predicate: (list) => HELD.predicate(list) && isAsBefore(list),
  });
}
