import { ButtonLink } from "@/components/button-link";
import { ProposedBy } from "@/components/proposed-by";
import { SupportBar } from "@/components/support-bar";
import { useComposerHref } from "@/components/use-composer-href";
import { ViewNote } from "@/components/view";
import { useAccountNames } from "@/members/use-account-names";
import { StakeView } from "@/voting/stake-view";

import { BudgetLinePage } from "./budget-line-page";
import { CLAIM_VIEW, itemOf } from "./claim-view";
import { claimHref, CLAIM_WORDS } from "./claim-words";
import { SignalAmount } from "./signal-amount";
import { useBudgetLines } from "./use-claim-items";

/** Weighing the budget lines against each other. */
const STAKES = {
  proposed: {
    title: "Stake on several budget lines",
    intro:
      "Split one amount between them, FOR the lines you want funded and AGAINST the ones you don’t.",
    back: "Back to the budget lines",
  },
};

export interface BudgetLinesProps {
  userAddress?: string;
}

/** The lines anyone proposes the budget pays for, each with the part of it their support asks for. */
export function BudgetLines({ userAddress }: BudgetLinesProps) {
  const { items, claims, isLoading, error } = useBudgetLines(userAddress);
  const { nameOf, imageOf } = useAccountNames(
    items.map((line) => line.proposer),
  );
  const proposeHref = useComposerHref("budget");

  if (error)
    return (
      <ViewNote title="Budget lines couldn’t be loaded">
        Check your connection. The page keeps trying.
      </ViewNote>
    );
  return (
    <StakeView
      type={CLAIM_VIEW.budgetLine}
      items={items}
      isLoading={isLoading}
      isSection
      me={userAddress}
      href={(line) => claimHref("budgetLine", line.id)}
      peek={(id) => <BudgetLinePage id={id} userAddress={userAddress} />}
      properties={(line) => (
        <>
          <SignalAmount signal={line.signal} />
          <SupportBar support={line.support} />
          <ProposedBy
            item={line}
            name={nameOf(line.proposer)}
            image={imageOf(line.proposer)}
          />
        </>
      )}
      empty={() => (
        <ViewNote title="No budget line proposed yet">
          <p>Say what the budget should pay for, and back it.</p>
          <ButtonLink to={proposeHref} variant="outline" className="mt-4">
            Propose a budget line
          </ButtonLink>
        </ViewNote>
      )}
      claims={claims}
      itemOf={itemOf}
      isLoadingClaims={isLoading}
      hasClaimsError={!!error}
      stakes={STAKES}
      claimHint={CLAIM_WORDS.budgetLine.hint}
    />
  );
}
