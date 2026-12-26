import {
  sharesOf,
  vaultOf,
  type TripleWithPositions,
} from "@intuition-box/core/intuition/queries";
import type { Hex } from "viem";

import { calculateStakeValue } from "./calculate-stake-value";
import { ClaimPosition, type ClaimSide } from "./types";

/** What the visitor holds on a claim, on the side they took: nobody holds both. */
export interface HeldStake {
  side: ClaimSide;
  /** The term they hold shares in: the claim's FOR, its counter-claim's AGAINST. */
  termId: Hex;
  shares: bigint;
  /** What the shares are worth now, in wei. */
  wei: bigint;
}

/** The visitor's stake on a claim, null when they hold none. */
export function heldOn(claim: TripleWithPositions): HeldStake | null {
  const against = sharesOf(claim.counter_positions);
  const shares = against > 0n ? against : sharesOf(claim.positions);
  if (shares <= 0n) return null;
  const isAgainst = against > 0n;
  const vault = vaultOf(isAgainst ? claim.counter_term : claim.term);
  return {
    side: isAgainst ? ClaimPosition.claimAgainst : ClaimPosition.claimFor,
    // term IDs are hex, which the indexer's types don't say
    termId: (isAgainst ? claim.counter_term_id : claim.term_id) as Hex,
    shares,
    wei: BigInt(
      calculateStakeValue(shares.toString(), vault?.current_share_price ?? "0"),
    ),
  };
}
