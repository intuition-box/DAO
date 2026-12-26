import {
  wholePercents,
  winnersOf,
} from "@intuition-box/core/quests/score-standings";
import { Skeleton } from "@waveso/ui/skeleton";

import { ViewNote } from "@/components/view";
import { LOCALE } from "@/lib/locale";

import type { QuestReward } from "./reward";
import { useQuestOutcome } from "./use-quest-outcome";

const PLACES = ["1st", "2nd", "3rd"];
const BARS = ["bg-primary", "bg-primary/60", "bg-primary/30"];

const fmt = (n: number) =>
  n.toLocaleString(LOCALE, { maximumFractionDigits: 2 });

export interface QuestResultsProps {
  questId: string;
  /** Past it, the votes are the ones at the close. */
  end: Date;
  reward: QuestReward | null;
  /** The quest has ended. While it runs, these are the results if it ended now. */
  isFinal: boolean;
}

/**
 * The three entries the members' votes put first, and how they share the
 * reward: live while the quest runs, then as the votes stood at its close
 * (use-quest-outcome.ts).
 */
export function QuestResults({
  questId,
  end,
  reward,
  isFinal,
}: QuestResultsProps) {
  const outcome = useQuestOutcome({ questId, end });
  const winners = winnersOf(outcome.standings);
  const percents = wholePercents(winners.map((w) => w.split));

  if (outcome.isLoading)
    return (
      <div role="status" className="space-y-4">
        <p className="text-sm text-muted">
          {isFinal ? "Reading the votes at the close…" : "Counting the votes…"}
        </p>
        <Skeleton className="h-3 rounded-full" />
        <Skeleton className="h-28 rounded-lg" />
      </div>
    );
  if (outcome.error)
    return (
      <p className="text-sm text-danger">
        The votes couldn’t be counted. Refresh the page to try again.
      </p>
    );
  if (winners.length === 0)
    return (
      <ViewNote title={isFinal ? "No winner" : "No member has voted yet"}>
        {isFinal
          ? "No member voted on this quest."
          : "The first votes of members show here."}
      </ViewNote>
    );
  return (
    <>
      <p className="max-w-prose text-base leading-relaxed text-muted">
        {outcome.memberVoters} of {outcome.memberCount} members{" "}
        {isFinal ? "voted" : "have voted"}, one vote each, whatever they staked.{" "}
        {isFinal
          ? "The top three entries share the reward by their part of those votes."
          : "If the quest ended now, the reward would be shared like this."}
      </p>
      <div
        className="mt-4 flex h-3 overflow-hidden rounded-full bg-secondary"
        aria-hidden
      >
        {winners.map((w, i) => (
          <div
            key={w.tripleId}
            className={`${BARS[i]} border-r-2 border-foundation last:border-r-0`}
            style={{ width: `${w.split * 100}%` }}
          />
        ))}
      </div>
      <ol className="mt-4 grid gap-3 @xl:grid-cols-3">
        {winners.map((w, i) => (
          <li
            key={w.tripleId}
            className="rounded-lg border border-edge bg-surface p-4"
          >
            <div className="flex items-center justify-between gap-2 text-sm text-muted">
              <span className="flex items-center gap-2 font-medium">
                <span
                  aria-hidden
                  className={`size-2.5 rounded-full ${BARS[i]}`}
                />
                {PLACES[i]}
              </span>
              <span className="tabular-nums">{percents[i]}%</span>
            </div>
            <p className="mt-2 font-medium break-words text-contrast">
              {w.label}
            </p>
            {reward && (
              <p className="mt-2 text-xl font-semibold text-contrast tabular-nums">
                {fmt(reward.amount * w.split)}{" "}
                <span className="text-sm font-normal text-muted">
                  {reward.unit}
                </span>
              </p>
            )}
            <p
              className="mt-1 text-xs text-muted tabular-nums"
              title="Member votes, one member one vote"
            >
              {fmt(w.score)} member {w.score === 1 ? "vote" : "votes"}
            </p>
          </li>
        ))}
      </ol>
      {isFinal && (
        <p className="mt-3 text-sm text-muted">
          {outcome.source === "snapshot"
            ? `Counted at block ${String(outcome.block)}, the last of the quest. Later changes don’t count.`
            : "Counted from current positions, which can still move. The vote at the close couldn’t be read. Refresh the page to try again."}
        </p>
      )}
    </>
  );
}
