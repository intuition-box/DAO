import type { ReactNode } from "react";
import { useSearchParams } from "react-router";

import type { Stage } from "@intuition-box/core/dao/stage";
import type {
  GetTriplesWithPositionsData,
  TripleWithPositions,
} from "@intuition-box/core/intuition/queries";
import { Skeleton } from "@waveso/ui/skeleton";
import { ArrowLeft } from "lucide-react";

import { ButtonLink } from "@/components/button-link";
import { StageView, type StageViewProps } from "@/components/stage-view";
import { ViewNote } from "@/components/view";
import type { StageGroup, ViewItem } from "@/components/view-items";
import { STAGE_VIEW } from "@/components/view-state";
import type { ClaimStandings } from "@/quests/standings";

import { StakeDistribution } from "./stake-distribution";
import { StakeFromPerspective } from "./stake-from-perspective";
import type { ClaimHint } from "./types";
import { useStakeSeveral, VIEW_ID } from "./use-stake-several";

/** What the page says above the claims of one stage. */
export interface StageStakes {
  title: string;
  /** What one amount split between them does. */
  intro: string;
  /** The way back to the view, "Back to the proposals". */
  back: string;
}

export interface StakeViewProps<T extends ViewItem> extends Omit<
  StageViewProps<T>,
  "stageAction"
> {
  /** The claims behind the items: every one of them, whatever its stage. */
  claims?: GetTriplesWithPositionsData;
  /** The item a claim is about, by its id. */
  itemOf: (claim: TripleWithPositions) => string | undefined;
  isLoadingClaims: boolean;
  /** Whether the claims couldn't be read. */
  hasClaimsError: boolean;
  /** The stages one can stake on several items of at once. */
  stakes: Partial<Record<Stage, StageStakes>>;
  /** What a claim says, and what FOR and AGAINST say of it. */
  claimHint: ClaimHint;
  /** The members' vote on the claims: with it, one picks the perspective the sliders start from. */
  standings?: ClaimStandings;
}

/**
 * A view whose items are claims to stake on. Beside a stage's name, "Stake on
 * several" opens its claims together, to split one amount between them, FOR
 * or AGAINST, as the votes on a quest's entries are.
 */
export function StakeView<T extends ViewItem>(
  props: StakeViewProps<T>,
): ReactNode {
  return (
    // the links that open and close the sliders lead here, on a page with more above
    <div id={VIEW_ID} className="scroll-mt-6">
      <StakeViewContent {...props} />
    </div>
  );
}

function StakeViewContent<T extends ViewItem>({
  claims,
  itemOf,
  isLoadingClaims,
  hasClaimsError,
  stakes,
  claimHint,
  standings,
  ...view
}: StakeViewProps<T>): ReactNode {
  const [params] = useSearchParams();
  const several = useStakeSeveral();
  const { stage } = STAGE_VIEW.read(params);
  const said = several.isOpen && stage ? stakes[stage] : undefined;

  if (!said) {
    const stageAction = (group: StageGroup<T>) =>
      stakes[group.stage] &&
      group.items.length > 1 && (
        <ButtonLink to={several.openHref(group.stage)} size="sm">
          Stake on several
        </ButtonLink>
      );
    return <StageView {...view} stageAction={stageAction} />;
  }

  if (hasClaimsError)
    return (
      <ViewNote title="The stakes couldn’t be loaded">
        Check your connection and refresh the page.
      </ViewNote>
    );
  if (view.isLoading || isLoadingClaims)
    return <Skeleton className="h-72 rounded-lg" />;

  const inStage = new Set(
    view.items.filter((item) => item.stage === stage).map((item) => item.id),
  );
  const triples = (claims?.triples ?? []).filter((claim) =>
    inStage.has(itemOf(claim) ?? ""),
  );
  return (
    // as wide as the list of claims, so the words line up with it
    <section aria-labelledby="stakes-title" className="mx-auto max-w-4xl">
      <ButtonLink
        to={several.closeHref}
        variant="ghost"
        size="sm"
        className="-ml-3"
      >
        <ArrowLeft aria-hidden />
        {said.back}
      </ButtonLink>
      <h2
        id="stakes-title"
        className="mt-3 text-xl font-semibold text-contrast"
      >
        {said.title}
      </h2>
      <p className="mt-1 max-w-prose text-base leading-relaxed text-muted">
        {said.intro}
      </p>
      <div className="mt-4">
        {!claims || triples.length === 0 ? (
          view.empty(stage)
        ) : standings ? (
          <StakeFromPerspective
            claims={{ ...claims, triples }}
            standings={standings}
            userAddress={view.me}
            claimHint={claimHint}
          />
        ) : (
          <StakeDistribution
            triplesData={{ ...claims, triples }}
            userAddress={view.me}
            claimHint={claimHint}
          />
        )}
      </div>
    </section>
  );
}
