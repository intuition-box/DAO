import { useMemo } from "react";

import {
  sharesOf,
  type GetTriplesWithPositionsData,
} from "@intuition-box/core/intuition/queries";
import {
  wholePercents,
  winnersOf,
} from "@intuition-box/core/quests/score-standings";

import { ButtonLink } from "@/components/button-link";
import { useComposerHref } from "@/components/use-composer-href";
import { ViewNote } from "@/components/view";
import { CarriedVoices } from "@/delegation/carried-voices";
import { LOCALE } from "@/lib/locale";
import { useAuth } from "@/lib/use-auth";
import { PerspectiveSelect } from "@/voting/perspective";
import {
  globalRanking,
  membersRanking,
  MINE,
  type Perspective,
} from "@/voting/ranking";
import { StakeDistribution } from "@/voting/stake-distribution";
import { usePerspective } from "@/voting/use-perspective";

import { MemberBreakdown } from "./member-breakdown";
import type { QuestReward } from "./reward";
import { useMemberNames } from "./use-member-names";
import { useQuestOutcome } from "./use-quest-outcome";

const PLACES = ["1st", "2nd", "3rd"];
const fmt = (n: number) =>
  n.toLocaleString(LOCALE, { maximumFractionDigits: 2 });

/** What each perspective orders the entries by, before and after the close. */
const SAYS: Record<"open" | "closed", Record<Perspective, string>> = {
  open: {
    global:
      "Everyone’s votes, as a starting point. Adjust the sliders to make them yours, then vote.",
    members:
      "The members’ votes, one vote each, which decide the reward. Adjust the sliders to make them yours, then vote.",
    mine: "Your current vote. Adjust the sliders and update it.",
  },
  closed: {
    global: "Everyone’s stakes are shown as they stand now.",
    members:
      "The entries stand as the members’ votes left them, which decided the reward. Each card shows how much of their vote each member gave it.",
    mine: "Your stakes are shown as they stand now.",
  },
};

export interface QuestEntriesProps {
  questId: string;
  entries: GetTriplesWithPositionsData;
  end?: Date | null;
  reward: QuestReward | null;
  /** The quest has ended: the ranking the members' votes left, with nothing to move. */
  isClosed: boolean;
  userAddress?: string;
}

/**
 * The quest's entries and the vote on them. While it runs, one splits a stake
 * between them, from the perspective picked. Once it has ended, they stand as
 * the members' votes left them at the close, each with what it won.
 */
export function QuestEntries({
  questId,
  entries,
  end,
  reward,
  isClosed,
  userAddress,
}: QuestEntriesProps) {
  const members = useQuestOutcome({ questId, end });
  const nameOf = useMemberNames();
  const { authenticated } = useAuth();
  const submitHref = useComposerHref("entry", questId);
  const hasVoted = entries.triples.some(
    (t) => sharesOf(t.positions) > 0n || sharesOf(t.counter_positions) > 0n,
  );
  // by default everyone's votes; someone who already voted starts from their own
  const { perspective, perspectives, setPerspective } = usePerspective({
    hasVoted,
    // an ended quest opens on the ranking that decided the reward
    fallback: isClosed ? "members" : undefined,
  });
  const ranking = useMemo(
    () =>
      perspective === "members"
        ? membersRanking({
            standings: members.standings,
            memberVoters: members.memberVoters,
            isLoading: members.isLoading,
          })
        : perspective === "mine"
          ? MINE
          : globalRanking(entries.triples),
    [
      perspective,
      entries,
      members.standings,
      members.memberVoters,
      members.isLoading,
    ],
  );

  if (entries.triples.length === 0)
    return isClosed ? (
      <ViewNote title="No entry was submitted">
        This quest ended without one.
      </ViewNote>
    ) : (
      <ViewNote title="No entry yet">
        <p>Take on the quest, and link your work.</p>
        <ButtonLink to={submitHref} variant="outline" className="mt-4">
          Submit an entry
        </ButtonLink>
      </ViewNote>
    );

  const winners = winnersOf(members.standings);
  const percents = wholePercents(winners.map((w) => w.split));
  const prizeOf = (tripleId: string) => {
    const i = winners.findIndex((w) => w.tripleId === tripleId);
    if (i < 0)
      return <span className="text-sm text-muted">Not in the top three</span>;
    return (
      <span className="inline-flex flex-wrap items-baseline gap-x-2 text-sm">
        <span className="rounded-full border border-primary/40 bg-primary/10 px-2.5 py-0.5 text-xs font-medium text-primary">
          {PLACES[i]} place
        </span>
        {reward && (
          <span className="text-base font-semibold text-contrast tabular-nums">
            {fmt(reward.amount * winners[i].split)}{" "}
            <span className="text-sm font-normal text-muted">
              {reward.unit}
            </span>
          </span>
        )}
        <span className="text-muted">{percents[i]}% of the reward</span>
      </span>
    );
  };
  // an ended quest's cards say how the members voted: none while that can't be
  // read. A running one's hold the vote being set, and stay
  const isUnread = isClosed && perspective === "members" && !!members.error;
  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 @xl:flex-row @xl:items-start @xl:justify-between">
        <p className="max-w-prose text-base leading-relaxed text-muted">
          {isClosed && (
            <>
              <span className="text-contrast">Voting is closed.</span> New
              stakes no longer count, and you can still redeem yours.{" "}
            </>
          )}
          {perspective === "members" && members.isLoading
            ? "Reading the members’ votes…"
            : perspective === "members" && members.error
              ? "The members’ votes couldn’t be counted yet. The page keeps trying, and the Global perspective shows everyone’s meanwhile."
              : perspective === "members" &&
                  isClosed &&
                  members.source === "live"
                ? "The votes at the close couldn’t be read, so the entries stand by the members’ stakes as they are now."
                : SAYS[isClosed ? "closed" : "open"][perspective]}
        </p>
        <PerspectiveSelect
          perspective={perspective}
          perspectives={perspectives}
          onChange={setPerspective}
        />
      </div>
      <StakeDistribution
        questId={questId}
        triplesData={isUnread ? undefined : entries}
        userAddress={userAddress}
        ranking={ranking}
        closed={isClosed}
        renderBeside={
          isClosed && !members.isLoading && !members.error ? prizeOf : undefined
        }
        renderExtra={
          isClosed && perspective === "members" && !members.isLoading
            ? (tripleId) => (
                <MemberBreakdown
                  votes={members.votes.byEntry.get(tripleId)}
                  nameOf={nameOf}
                />
              )
            : undefined
        }
      />
      {/* the delegate's voices, after its own vote (spec/plan/delegate-phase.md) */}
      {authenticated && !isClosed && (
        <CarriedVoices questId={questId} triples={entries.triples} />
      )}
    </div>
  );
}
