import type { Stage } from "@intuition-box/core/dao/stage";
import type { AtomWithTriples } from "@intuition-box/core/intuition/queries";
import {
  BEST_OF,
  QUEST_COLLECTION,
} from "@intuition-box/core/quests/constants";
import { Skeleton } from "@waveso/ui/skeleton";

import { CopyId } from "@/components/copy-id";
import { ItemProperty } from "@/components/item-page";
import {
  ProposedProperties,
  StageProperty,
  SupportProperty,
} from "@/components/item-properties";
import { relativeTime } from "@/lib/relative-time";
import { useNow } from "@/lib/use-now";
import { useAccountNames } from "@/members/use-account-names";

import { LaterDates } from "./later-dates";
import { LeftStakes } from "./left-stakes";
import { formatDays } from "./quest-dates";
import { QuestPhaseNote } from "./quest-phase-note";
import { formatReward, type QuestReward } from "./reward";
import { useQuestSupport } from "./use-quest-support";
import { questLaterDates } from "./use-quests";

const DAY = 24 * 60 * 60 * 1000;

export interface QuestPanelProps {
  quest: AtomWithTriples;
  stage: Stage;
  start?: Date | null;
  end?: Date | null;
  /** 'UTC' when the dates are timestamps: they are read as UTC days (ADR 0010). */
  timeZone?: "UTC";
  reward: QuestReward | null;
  /** Undefined while they are read. */
  entryCount?: number;
  userAddress?: string;
}

/** What is known of a quest, in the panel of its page. */
export function QuestPanel({
  quest,
  stage,
  start,
  end,
  timeZone,
  reward,
  entryCount,
  userAddress,
}: QuestPanelProps) {
  // the claim that put it on the list: who made it is who proposed it, as the view says
  const proposal = quest.as_subject_triples.find(
    (t) =>
      t.predicate?.label === BEST_OF && t.object?.label === QUEST_COLLECTION,
  );
  const proposer = proposal?.creator_id ?? quest.creator_id;
  const proposedAt = proposal?.created_at ?? quest.created_at;
  const { nameOf, imageOf } = useAccountNames([proposer]);
  const isScheduled = stage !== "proposed" && !!start && !!end;
  return (
    <>
      <StageProperty stage={stage}>
        {/* who may vote now: the delegates' window exists for quests dated by timestamps only (ADR 0002) */}
        {stage === "live" && timeZone === "UTC" && start && end && (
          <QuestPhaseNote start={start} end={end} />
        )}
      </StageProperty>
      {isScheduled && (
        <ItemProperty label="Dates">
          <Dates stage={stage} start={start} end={end} timeZone={timeZone} />
          {stage !== "ended" && (
            <LaterDates
              holders={questLaterDates(quest.as_subject_triples, userAddress)}
            />
          )}
        </ItemProperty>
      )}
      {isScheduled && (
        <ItemProperty label="Reward">
          {reward ? (
            <>
              {formatReward(reward)}
              <span className="block text-muted">
                Shared by the top three entries
              </span>
            </>
          ) : (
            <span className="text-muted">Not set yet</span>
          )}
        </ItemProperty>
      )}
      {stage === "proposed" && (
        <Support questId={quest.term_id} userAddress={userAddress} />
      )}
      {userAddress && (
        <LeftStakes quest={quest} stage={stage} userAddress={userAddress} />
      )}
      {(stage === "live" || stage === "ended") && (
        <ItemProperty label="Entries">
          {entryCount === undefined ? (
            <Skeleton className="h-4 w-8 rounded-sm" />
          ) : (
            <span className="tabular-nums">{entryCount}</span>
          )}
        </ItemProperty>
      )}
      <ProposedProperties
        by={proposer}
        name={nameOf(proposer)}
        image={imageOf(proposer)}
        at={proposedAt}
      />
      <ItemProperty label="Quest ID">
        <CopyId value={quest.term_id} what="the quest’s ID" />
      </ItemProperty>
    </>
  );
}

/** The quest's days, and how far along them it is. */
function Dates({
  stage,
  start,
  end,
  timeZone,
}: {
  stage: Stage;
  start: Date;
  end: Date;
  timeZone?: "UTC";
}) {
  const now = useNow(60_000);
  const left = Math.max(1, Math.ceil((end.getTime() - now) / DAY));
  const caption =
    stage === "upcoming"
      ? `Opens ${relativeTime(new Date(now), start)}`
      : stage === "ended"
        ? `Ended ${relativeTime(new Date(now), end)}`
        : `${left} ${left === 1 ? "day" : "days"} left`;
  const progress = Math.round(
    ((now - start.getTime()) / (end.getTime() - start.getTime())) * 100,
  );
  const { first, last } = formatDays(start, end, { timeZone });
  return (
    <>
      {first} <span aria-hidden>→</span>
      <span className="sr-only">to</span> {last}
      {stage === "live" && (
        <span
          role="progressbar"
          aria-label="How far along the quest is"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progress}
          className="mt-2 block h-1 overflow-hidden rounded-full bg-secondary"
        >
          <span
            className="block h-full rounded-full bg-primary"
            // computed at runtime from the dates, so an inline style (CLAUDE.md)
            style={{ width: `${progress}%` }}
          />
        </span>
      )}
      <span className="mt-0.5 block text-muted">
        {caption}
        {/* the days above are UTC's, and may not be the reader's */}
        {timeZone === "UTC" && " (UTC)"}
      </span>
    </>
  );
}

/** What is staked on a proposal's claim. */
function Support({
  questId,
  userAddress,
}: {
  questId: string;
  userAddress?: string;
}) {
  return (
    <SupportProperty
      support={useQuestSupport(userAddress).supportOf(questId)}
    />
  );
}
