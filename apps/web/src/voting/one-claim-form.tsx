import { useId, type FormEvent, type ReactNode } from "react";

import { Triple } from "@intuition-box/ui/triple";
import { Button } from "@waveso/ui/button";
import { RadioGroup, RadioGroupItem } from "@waveso/ui/radio-group";

import { fmtTrust } from "@/components/amount";
import { AmountInput } from "@/components/amount-input";
import { Field } from "@/components/forms";

import type { HeldStake } from "./held-stake";
import { RedeemStake } from "./redeem-stake";
import { ClaimPosition, type ClaimSide, type VoteItem } from "./types";

export interface OneClaimFormProps {
  item: VoteItem;
  /** What the visitor holds on it. */
  held: HeldStake | null;
  /** The side picked, or held; null until the visitor picks one. */
  side: ClaimSide | null;
  onSideChange: (side: ClaimSide) => void;
  /** What the visitor wants staked on it in all, as typed. */
  amount: string;
  onAmountChange: (amount: string) => void;
  /** What is wrong with the amount, or "". */
  problem: string;
  /** What the button does, in its own words, "Stake 0.01 TRUST FOR". */
  submitLabel: string;
  canSubmit: boolean;
  isSubmitting: boolean;
  onSubmit: () => void;
  /** What a change to a stake already held comes to. */
  note?: string;
  /** The transactions being sent, while they run. */
  operations: ReactNode;
  userAddress: string;
  /** "Redeem now" took out some of the stake, or all of it. */
  onRedeemed: () => void;
}

const SIDES = [
  {
    value: ClaimPosition.claimFor,
    label: "FOR",
    picked: "has-data-checked:border-primary has-data-checked:bg-primary/10",
    dot: "",
  },
  {
    value: ClaimPosition.claimAgainst,
    label: "AGAINST",
    picked: "has-data-checked:border-warning has-data-checked:bg-warning/10",
    dot: "data-checked:border-warning data-checked:bg-warning",
  },
] as const;

/**
 * One claim to stake on, on its item's own page: a side, with what it holds
 * so far, and an amount. The sliders of a list split one amount between
 * claims; with one claim there is nothing to split.
 */
export function OneClaimForm({
  item,
  held,
  side,
  onSideChange,
  amount,
  onAmountChange,
  problem,
  submitLabel,
  canSubmit,
  isSubmitting,
  onSubmit,
  note,
  operations,
  userAddress,
  onRedeemed,
}: OneClaimFormProps) {
  const id = useId();
  const stakes = {
    for: { wei: item.tvlFor, accounts: item.numPositionsFor },
    against: { wei: item.tvlAgainst, accounts: item.numPositionsAgainst },
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (canSubmit && !isSubmitting) onSubmit();
  };

  return (
    <>
      <form onSubmit={handleSubmit} className="space-y-4">
        <p className="text-sm text-muted">
          <span className="sr-only">You stake on the claim </span>
          <Triple
            subject={item.subject}
            predicate={item.predicate}
            object={item.object}
          />
        </p>
        <RadioGroup
          aria-label="Your side"
          value={side}
          onValueChange={(next) => {
            const picked = SIDES.find((s) => s.value === next)?.value;
            if (picked) onSideChange(picked);
          }}
          className="@xl:grid-cols-2"
        >
          {SIDES.map(({ value, label, picked, dot }) => (
            <label
              key={value}
              htmlFor={`${id}-${value}-radio`}
              className={`flex cursor-clickable items-start gap-3 rounded-lg border border-edge p-4 motion-color hover:bg-highlighted ${picked}`}
            >
              <RadioGroupItem
                id={`${id}-${value}-radio`}
                value={value}
                aria-labelledby={`${id}-${value}`}
                aria-describedby={`${id}-${value}-stakes`}
                className={dot}
              />
              <span>
                <span
                  id={`${id}-${value}`}
                  className="block font-medium text-contrast"
                >
                  {label}
                </span>
                <span
                  id={`${id}-${value}-stakes`}
                  className="block text-sm text-muted tabular-nums"
                >
                  {stakedSoFar(stakes[value])}
                </span>
              </span>
            </label>
          ))}
        </RadioGroup>

        <div className="flex flex-wrap items-end gap-3">
          <div className="w-40">
            <Field id={`${id}-amount`} label={`Your stake (${item.currency})`}>
              <AmountInput
                id={`${id}-amount`}
                value={amount}
                onValueChange={onAmountChange}
                aria-invalid={!!problem}
                aria-describedby={problem ? `${id}-problem` : undefined}
              />
            </Field>
          </div>
          <Button type="submit" disabled={!canSubmit || isSubmitting}>
            {isSubmitting ? "Updating…" : submitLabel}
          </Button>
          {problem && (
            <p id={`${id}-problem`} className="basis-full text-xs text-muted">
              {problem}
            </p>
          )}
        </div>
      </form>

      {note && <p className="mt-3 text-sm text-warning">{note}</p>}
      {held && (
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-muted">
          <span>
            You hold{" "}
            <span className="text-contrast tabular-nums">
              {fmtTrust(held.wei)}
            </span>{" "}
            {held.side === ClaimPosition.claimFor ? "FOR" : "AGAINST"}.
          </span>
          <RedeemStake
            stake={held}
            userAddress={userAddress}
            isDisabled={isSubmitting}
            onRedeemed={onRedeemed}
          />
        </div>
      )}
      <div className="mt-4 empty:hidden">{operations}</div>
    </>
  );
}

/** What a side holds so far. One nobody holds still has the few wei MultiVault locked in it. */
const stakedSoFar = ({ wei, accounts }: { wei: string; accounts: number }) =>
  accounts === 0
    ? "Nobody yet"
    : `${fmtTrust(BigInt(wei))} from ${accounts} ${accounts === 1 ? "account" : "accounts"}`;
