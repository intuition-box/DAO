import { Link } from "react-router";

import type { Stage } from "@intuition-box/core/dao/stage";
import { AccountAvatar } from "@intuition-box/ui/account-avatar";
import { getAddress } from "viem";

import { shortAddress } from "@/components/account";
import { ButtonLink } from "@/components/button-link";
import { PageHeader } from "@/components/page-header";
import { useComposerHref } from "@/components/use-composer-href";
import { ViewNote } from "@/components/view";
import { StakeView } from "@/voting/stake-view";

import { InterimRule } from "./interim-rule";
import { MemberProperties } from "./member-properties";
import { MEMBER_VIEW } from "./member-view";
import { MEMBERSHIP_CLAIM } from "./membership-claim";
import { PersonPage } from "./person-page";
import { PersonSummary } from "./person-summary";
import { accountOf, useMemberItems } from "./use-member-items";

/** Saying who should be a member, and who should stay one. */
const STAKES = {
  proposed: {
    title: "Stake on several nominations",
    intro:
      "Split one amount between them, FOR the people who should be members and AGAINST the ones who shouldn’t. An approver decides, and your stakes show what the community wants.",
    back: "Back to the nominations",
  },
  live: {
    title: "Stake on several members",
    intro:
      "Split one amount between them, FOR the ones who should stay members and AGAINST the ones who shouldn’t. An approver decides, and your stakes show what the community wants.",
    back: "Back to the members",
  },
};

export interface MembersPageProps {
  userAddress?: string;
}

/** The members, and the people nominated to join them, by stage. */
export function MembersPage({ userAddress }: MembersPageProps) {
  const { items, claims, imageOf, isLoading, error } =
    useMemberItems(userAddress);
  const nominateHref = useComposerHref("member");

  return (
    <div className="w-full py-6">
      <PageHeader title="Members">
        Members pick the quest winners, and each one’s vote counts once,
        whatever they stake. Anyone can{" "}
        <Link to={nominateHref}>nominate someone</Link>.
      </PageHeader>
      <div className="mt-4">
        <InterimRule />
      </div>

      <div className="mt-6">
        {error ? (
          <ViewNote title="Members couldn’t be loaded">
            Check your connection. The page keeps trying.
          </ViewNote>
        ) : (
          <StakeView
            type={MEMBER_VIEW}
            items={items}
            isLoading={isLoading}
            me={userAddress}
            href={(item) => `/members/${item.id}`}
            peek={(id) => (
              <PersonPage address={getAddress(id)} userAddress={userAddress} />
            )}
            media={(item, layout) => (
              <AccountAvatar
                address={item.id}
                image={item.person.image}
                size={layout === "cards" ? "default" : "xs"}
                member={item.stage === "live"}
              />
            )}
            // a board's are as short as its rows, for its columns to be read at a glance
            card={(item, layout) =>
              layout === "cards"
                ? {
                    subtitle: item.isTitleData
                      ? undefined
                      : shortAddress(item.id),
                    body: (
                      <PersonSummary
                        reputation={item.person.reputation}
                        isLoading={item.isReading}
                        imageOf={imageOf}
                      />
                    ),
                  }
                : {}
            }
            properties={(item, layout) => (
              <MemberProperties item={item} isSummed={layout === "cards"} />
            )}
            empty={(stage) => <NoOne stage={stage} href={nominateHref} />}
            claims={claims}
            itemOf={accountOf}
            isLoadingClaims={isLoading}
            hasClaimsError={!!error}
            stakes={STAKES}
            claimHint={MEMBERSHIP_CLAIM}
          />
        )}
      </div>
    </div>
  );
}

/** What an empty stage says, or the whole view before the first nomination (null). */
function NoOne({ stage, href }: { stage: Stage | null; href: string }) {
  return (
    <ViewNote
      title={stage === "proposed" ? "No one is nominated" : "No member yet"}
    >
      <p>
        {stage === "live"
          ? "An approver backs a nomination to make someone a member."
          : "Anyone can say who should be a member."}
      </p>
      {stage !== "live" && (
        <ButtonLink to={href} variant="outline" className="mt-4">
          Nominate someone
        </ButtonLink>
      )}
    </ViewNote>
  );
}
