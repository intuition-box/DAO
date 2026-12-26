import type { ReactNode } from "react";

import type { DaoClaimKind } from "@intuition-box/core/dao/claims";
import type { GetTriplesWithPositionsData } from "@intuition-box/core/intuition/queries";

import { ItemActivity } from "@/activity/item-activity";
import {
  ItemPage,
  ItemPageSkeleton,
  MissingItem,
} from "@/components/item-page";
import {
  ProposedProperties,
  StageProperty,
  SupportProperty,
} from "@/components/item-properties";
import { useAccountNames } from "@/members/use-account-names";
import { StakeOnOne } from "@/voting/stake-on-one";

import type { ClaimItem } from "./claim-view";
import { CLAIM_WORDS } from "./claim-words";

export interface ClaimPageProps {
  kind: DaoClaimKind;
  /** The value or the budget line; none when its address leads to no claim. */
  item?: ClaimItem;
  /** The claims of its kind, its own among them. */
  claims?: GetTriplesWithPositionsData;
  isLoading: boolean;
  hasError: boolean;
  /** What its kind says of it besides its support, as `ItemProperty`s. */
  properties?: ReactNode;
  userAddress?: string;
}

/** One value or budget line on its own page: what it means, where it stands, the staking on it alone, and its activity. */
export function ClaimPage({
  kind,
  item,
  claims,
  isLoading,
  hasError,
  properties,
  userAddress,
}: ClaimPageProps) {
  const words = CLAIM_WORDS[kind];
  const { nameOf, imageOf } = useAccountNames([item?.proposer]);

  if (isLoading) return <ItemPageSkeleton kind={words.page.label} />;
  if (!item)
    return (
      <MissingItem
        title={words.missing}
        hasError={hasError}
        page={words.page}
        others={words.compare}
      />
    );

  return (
    <ItemPage
      page={words.page}
      title={item.title}
      description={item.description}
      properties={
        <>
          <StageProperty stage={item.stage} />
          <SupportProperty support={item.support} />
          {properties}
          <ProposedProperties
            by={item.proposer}
            name={nameOf(item.proposer)}
            image={imageOf(item.proposer)}
            at={item.createdAt}
          />
        </>
      }
    >
      <StakeOnOne
        title={words.question}
        intro={words.intro}
        claims={
          claims && {
            ...claims,
            triples: claims.triples.filter((t) => t.term_id === item.claimId),
          }
        }
        isLoading={false}
        missing={words.missing}
        compare={words.compare}
        userAddress={userAddress}
      />
      <ItemActivity claimId={item.claimId} />
    </ItemPage>
  );
}
