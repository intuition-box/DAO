import { useMemo } from "react";

import { supportOf } from "@intuition-box/core/dao/support";
import { INTUITION } from "@intuition-box/core/intuition/network";
import type { TripleWithPositions } from "@intuition-box/core/intuition/queries";
import { AccountAvatar } from "@intuition-box/ui/account-avatar";
import { Skeleton } from "@waveso/ui/skeleton";
import type { Address } from "viem";

import { ACTIVITY_SECTION } from "@/activity/activity-section";
import { ItemActivity } from "@/activity/item-activity";
import { ButtonLink } from "@/components/button-link";
import { updateDraft } from "@/components/composer-draft";
import { CopyId } from "@/components/copy-id";
import {
  ItemPage,
  ItemPageSkeleton,
  ItemProperty,
  ItemSection,
} from "@/components/item-page";
import {
  ProposedProperties,
  StageProperty,
  SupportProperty,
} from "@/components/item-properties";
import { useComposerHref } from "@/components/use-composer-href";
import { useQuestMembers } from "@/quests/standings";
import { StakeOnOne } from "@/voting/stake-on-one";

import { useMembershipClaims } from "./members";
import { PersonReputation } from "./person-reputation";
import { useAccountNames } from "./use-account-names";
import { accountOf } from "./use-member-items";
import { usePeople, type Person } from "./use-people";

export interface PersonPageProps {
  address: Address;
  userAddress?: string;
}

const REPUTATION = { id: "what-others-say", title: "What others say" };
const MEMBERSHIP = { id: "membership", title: "Membership" };

/**
 * One person, whether they are a member, nominated, or neither yet (ADR 0143).
 * On a nomination the question comes first, since it is what there is to
 * decide. A member's page opens on who they are, and ends with it.
 */
export function PersonPage({ address, userAddress }: PersonPageProps) {
  const people = usePeople(useMemo(() => [address], [address]));
  const members = useQuestMembers();
  const claims = useMembershipClaims(userAddress);
  const nominateHref = useComposerHref("member");
  // the most staked comes first: someone nominated twice keeps that claim
  const claim = claims.data?.triples.find((t) => accountOf(t) === address);

  // their name and their stage come at once, not one after the other
  if (claims.isLoading || members.isLoading || people.isNaming)
    return <ItemPageSkeleton kind="Member" />;

  const person = people.of(address);
  const isNominated = !person.member && !!claim;
  const isUnknown = !person.member && !claim && !claims.error;

  const reputation = (
    <ItemSection key={REPUTATION.id} {...REPUTATION}>
      <PersonReputation
        reputation={person.reputation}
        isLoading={people.isLoading}
      />
    </ItemSection>
  );
  const activity = (
    <ItemActivity
      key={ACTIVITY_SECTION.id}
      account={address}
      claimId={claim?.term_id}
    />
  );
  const membership = !isUnknown && (
    <div key={MEMBERSHIP.id} id={MEMBERSHIP.id} className="scroll-mt-6">
      <StakeOnOne
        title={
          person.member
            ? "Should they stay a member?"
            : "Should they be a member?"
        }
        intro="Stake FOR if you think so, AGAINST if not. An approver decides, and the stakes show what the community wants."
        claims={
          claims.data && { ...claims.data, triples: claim ? [claim] : [] }
        }
        isLoading={false}
        missing="The stakes couldn’t be loaded. Check your connection and refresh the page."
        compare={
          person.member
            ? { href: "/members?stage=live", label: "See every member" }
            : {
                href: "/members?stage=proposed",
                label: "Compare the nominations",
              }
        }
        userAddress={userAddress}
      />
    </div>
  );

  return (
    <ItemPage
      page={{ href: "/members", label: "Members" }}
      title={person.name}
      avatar={
        <AccountAvatar
          address={address}
          image={person.image}
          size="lg"
          member={person.member}
        />
      }
      description={
        isUnknown ? "No one has nominated them as a member yet." : undefined
      }
      actions={
        isUnknown && (
          // the composer opens with them in it
          <ButtonLink
            to={nominateHref}
            onClick={() => updateDraft({ account: address })}
          >
            Nominate them
          </ButtonLink>
        )
      }
      properties={
        <PersonProperties
          person={person}
          claim={claim}
          isUnknown={isUnknown}
          isLoading={people.isLoading}
        />
      }
      sections={
        isUnknown
          ? [REPUTATION, ACTIVITY_SECTION]
          : isNominated
            ? [MEMBERSHIP, REPUTATION, ACTIVITY_SECTION]
            : [REPUTATION, ACTIVITY_SECTION, MEMBERSHIP]
      }
    >
      {isNominated
        ? [membership, reputation, activity]
        : [reputation, activity, membership]}
    </ItemPage>
  );
}

interface PersonPropertiesProps {
  person: Person;
  /** The claim that they are a member; none when no one nominated them. */
  claim?: TripleWithPositions;
  isUnknown: boolean;
  /** Whether their votes and the voices they carry are still being read. */
  isLoading: boolean;
}

/** Where they stand as a member, and what they do in the DAO. */
function PersonProperties({
  person,
  claim,
  isUnknown,
  isLoading,
}: PersonPropertiesProps) {
  const { nameOf, imageOf } = useAccountNames([claim?.creator_id]);
  const { quests, reputation } = person;
  const { carried } = reputation;
  return (
    <>
      {person.member ? (
        <StageProperty stage="live" label="Member" />
      ) : isUnknown ? (
        <ItemProperty label="Stage">Not nominated</ItemProperty>
      ) : (
        claim && <StageProperty stage="proposed" label="Nominated" />
      )}
      {claim && (
        <>
          <SupportProperty support={supportOf(claim)} />
          <ProposedProperties
            verb="Nominated"
            by={claim.creator_id}
            name={
              // worth knowing when one weighs a nomination
              claim.creator_id === person.account
                ? "Themselves"
                : nameOf(claim.creator_id)
            }
            image={
              claim.creator_id === person.account
                ? person.image
                : imageOf(claim.creator_id)
            }
            at={claim.created_at}
          />
        </>
      )}
      <ItemProperty label="Quests">
        {isLoading ? (
          <Skeleton className="h-4 w-20 rounded-sm" />
        ) : quests === 0 ? (
          "No vote yet"
        ) : (
          `Voted on ${quests}`
        )}
      </ItemProperty>
      {/* a network without delegation has none to read */}
      {carried && (
        <ItemProperty label="Voices">
          {carried.voices === 0 ? "Carries none" : `Carries ${carried.voices}`}
          {carried.members > 0 && (
            <span className="block text-muted">
              {carried.members} from members
            </span>
          )}
        </ItemProperty>
      )}
      <ItemProperty label="Address">
        <CopyId value={person.account} what="their address" />
        <a
          href={`${INTUITION.explorerUrl}/address/${person.account}`}
          target="_blank"
          rel="noreferrer"
          className="mt-0.5 block text-muted underline-offset-4 hover:text-contrast hover:underline"
        >
          See it on the explorer
        </a>
      </ItemProperty>
    </>
  );
}
