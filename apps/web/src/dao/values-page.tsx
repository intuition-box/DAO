import { Link } from "react-router";

import { ButtonLink } from "@/components/button-link";
import { PageHeader } from "@/components/page-header";
import { ProposedBy } from "@/components/proposed-by";
import { SupportBar } from "@/components/support-bar";
import { useComposerHref } from "@/components/use-composer-href";
import { ViewNote } from "@/components/view";
import { useAccountNames } from "@/members/use-account-names";
import { StakeView } from "@/voting/stake-view";

import { CLAIM_VIEW, itemOf } from "./claim-view";
import { claimHref, CLAIM_WORDS } from "./claim-words";
import { MemberShare } from "./member-share";
import { useValues } from "./use-claim-items";
import { ValuePage } from "./value-page";

/** Weighing the values against each other. */
const STAKES = {
  proposed: {
    title: "Stake on several values",
    intro:
      "Split one amount between them, FOR the ones Intuition Box should hold and AGAINST the ones it shouldn’t.",
    back: "Back to the values",
  },
};

export interface ValuesPageProps {
  userAddress?: string;
}

/** What Intuition Box stands for: the values anyone proposes, and what each one gathered. */
export function ValuesPage({ userAddress }: ValuesPageProps) {
  const { items, claims, standings, isLoading, error } = useValues(userAddress);
  const { nameOf, imageOf } = useAccountNames(
    items.map((value) => value.proposer),
  );
  const proposeHref = useComposerHref("value");
  const turnout = `${standings.memberVoters} of ${standings.members.length} members voted`;
  // before a first member votes, every value would say 0%
  const hasMembersVote =
    standings.isLoading || !!standings.error || standings.memberVoters > 0;

  return (
    <div className="w-full py-6">
      <PageHeader title="Values">
        What Intuition Box stands for, written by the people in it. Stake FOR
        the values the DAO should hold and AGAINST the ones it shouldn’t. Anyone
        can <Link to={proposeHref}>propose a value</Link>.
      </PageHeader>

      <div className="mt-6">
        {error ? (
          <ViewNote title="Values couldn’t be loaded">
            Check your connection. The page keeps trying.
          </ViewNote>
        ) : (
          <StakeView
            type={CLAIM_VIEW.value}
            items={items}
            isLoading={isLoading}
            me={userAddress}
            href={(value) => claimHref("value", value.id)}
            peek={(id) => <ValuePage id={id} userAddress={userAddress} />}
            properties={(value) => (
              <>
                {hasMembersVote && (
                  <MemberShare share={value.memberShare} turnout={turnout} />
                )}
                <SupportBar support={value.support} />
                <ProposedBy
                  item={value}
                  name={nameOf(value.proposer)}
                  image={imageOf(value.proposer)}
                />
              </>
            )}
            empty={() => (
              <ViewNote title="No value proposed yet">
                <p>Be the first to say what Intuition Box stands for.</p>
                <ButtonLink to={proposeHref} variant="outline" className="mt-4">
                  Propose a value
                </ButtonLink>
              </ViewNote>
            )}
            claims={claims}
            itemOf={itemOf}
            isLoadingClaims={isLoading}
            hasClaimsError={!!error}
            stakes={STAKES}
            claimHint={CLAIM_WORDS.value.hint}
            standings={standings}
          />
        )}
      </div>
    </div>
  );
}
