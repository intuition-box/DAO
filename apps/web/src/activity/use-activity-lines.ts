import { useMemo } from "react";

import { delegatedTxHashes } from "@intuition-box/core/delegation/delegated-votes";
import {
  groupHistory,
  type HistoryFilter,
} from "@intuition-box/core/delegation/history-casts";

import { useAccountNames } from "@/members/use-account-names";
import { useQuestMembers } from "@/quests/standings";
import type { EndedQuest } from "@/quests/use-quests";

import { activityLines, type ActivityLine } from "./activity-line";
import { useActivityFeed, type ActivityFeedOptions } from "./use-activity-feed";
import { useRedeemers } from "./use-redeemers";

export interface ActivityLinesOptions extends Omit<
  ActivityFeedOptions,
  "isWholeQuest"
> {
  /** The quests that ended, among the ones the lines tell of: one at the close of each says who won. */
  ended?: readonly EndedQuest[];
  /** With an `account`, its role in the lines to keep (ADR 0024). */
  role?: HistoryFilter;
}

const NONE: readonly EndedQuest[] = [];

/**
 * The activity, live (glossary, Activity), of the whole DAO or of one item,
 * someone's among them. What one transaction did to several items is one
 * line (ADR 0170), and so are the votes a delegate cast in one (ADRs 0024,
 * 0025).
 */
export function useActivityLines({
  ended = NONE,
  role,
  limit = 50,
  ...of
}: ActivityLinesOptions) {
  const { account } = of;
  const { events, loading, status, freshIds, redeemedTxs } = useActivityFeed({
    ...of,
    isWholeQuest: true,
    limit,
  });
  const castBy = useRedeemers(delegatedTxHashes(events));
  const { nameOf, imageOf } = useAccountNames([
    ...Object.values(castBy),
    ...events.map((event) => event.account.id),
  ]);
  const { members } = useQuestMembers();
  // the redeemed transactions are a wallet's (ADR 0024)
  const items = useMemo(
    () =>
      groupHistory(events, { castBy, wallet: account ?? null, redeemedTxs }),
    [account, events, castBy, redeemedTxs],
  );
  /** Whether there is more than it reads. */
  const isCut = events.length >= limit;
  /** Whether it couldn't be read, and there is nothing to show. */
  const isOffline = status === "error" && events.length === 0;
  return {
    lines: activityLines(items, {
      // alone, they would read as if nobody had done anything
      ended: isOffline ? NONE : ended,
      role: role && account ? { filter: role, wallet: account } : undefined,
      since: isCut ? events.at(-1)?.at : undefined,
    }),
    isCut,
    isLoading: loading,
    status,
    isOffline,
    nameOf,
    imageOf,
    isMember: (address: string) => members.some((m) => m === address),
    /** Whether a line just came in. */
    isFresh: (line: ActivityLine) =>
      freshIds.size > 0 && idsOf(line).some((id) => freshIds.has(id)),
  };
}

export type Activity = ReturnType<typeof useActivityLines>;

/** The events of a line, by ID. */
const idsOf = (line: ActivityLine): string[] => {
  if (line.kind === "end") return [];
  if (line.kind === "event") return [line.event.id];
  return (line.kind === "cast" ? line.votes : line.events).map(({ id }) => id);
};
