import { useState } from "react";

import { Button } from "@waveso/ui/button";

import type { HeldStake } from "./held-stake";
import { RedeemStakeModal } from "./redeem-stake-modal";

export interface RedeemStakeProps {
  stake: HeldStake;
  userAddress: string;
  /** What it is a stake on, for who hears the button alone, when several stand together. */
  on?: string;
  isDisabled?: boolean;
  /** It landed; the page shows it a moment later. */
  onRedeemed?: () => void;
}

/** "Redeem now": takes a stake back, or a part of it, in a transaction of its own. */
export function RedeemStake({
  stake,
  userAddress,
  on,
  isDisabled = false,
  onRedeemed = () => {},
}: RedeemStakeProps) {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <>
      <Button
        variant="outline"
        size="xs"
        aria-label={on && `Redeem now: ${on}`}
        disabled={isDisabled}
        onClick={() => setIsOpen(true)}
      >
        Redeem now
      </Button>
      <RedeemStakeModal
        isOpen={isOpen}
        onClose={() => setIsOpen(false)}
        termId={stake.termId}
        maxStakeWei={stake.wei}
        userAddress={userAddress}
        totalShares={stake.shares.toString()}
        onRedeemed={onRedeemed}
      />
    </>
  );
}
