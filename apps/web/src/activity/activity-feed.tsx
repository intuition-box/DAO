import { useId, useMemo, useState, type ReactNode } from "react";

import {
  filterHistory,
  groupHistory,
  type HistoryFilter,
} from "@intuition-box/core/delegation/history-casts";
import { Button } from "@waveso/ui/button";
import { Skeleton } from "@waveso/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@waveso/ui/toggle-group";

import { dayName } from "@/lib/relative-time";
import { useNow } from "@/lib/use-now";
import { useAccountNames } from "@/members/use-account-names";
import { useQuestMembers } from "@/quests/standings";
import type { EndedQuest } from "@/quests/use-quests";

import {
  ActivityRow,
  type ActivityLine,
  type ActivityPlace,
} from "./activity-row";
import {
  useActivityFeed,
  type ActivityEvent,
  type ActivityFeedOptions,
  type FeedStatus,
} from "./use-activity-feed";

function StatusBadge({ status }: { status: FeedStatus }) {
  const map: Record<FeedStatus, [string, string]> = {
    connecting: ["Connecting…", "bg-subtle"],
    live: ["Live", "bg-primary motion-safe:animate-pulse"],
    polling: ["Updating every 10s", "bg-info"],
    error: ["Offline", "bg-danger"],
  };
  const [label, dot] = map[status];
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted">
      <span className={`h-1.5 w-1.5 rounded-full ${dot}`} aria-hidden />
      {label}
    </span>
  );
}

const EMPTY =
  "rounded-lg border border-dashed border-edge px-4 py-8 text-center text-sm text-muted";

/** The History's chips (ADR 0024), each with the empty state of its filter. */
const HISTORY_FILTERS: Array<{
  value: HistoryFilter;
  label: string;
  empty: string;
}> = [
  {
    value: "all",
    label: "All",
    empty:
      "No activity yet. What you propose, back and vote on, the votes you cast for others and the ones cast for you will appear here.",
  },
  {
    value: "mine",
    label: "My own",
    empty:
      "Nothing of your own yet. Your proposals, stakes, votes and entries show here.",
  },
  {
    value: "for-others",
    label: "Cast for others",
    empty:
      "No votes cast for others yet. Votes you cast with a delegation show here.",
  },
  {
    value: "for-me",
    label: "Cast for me",
    empty:
      "No votes cast for you yet. Votes your delegates cast with your voting account show here.",
  },
];

/** The home page's quest filter, as toggle buttons: a click filters the History. */
function HistoryChips({
  value,
  onChange,
}: {
  value: HistoryFilter;
  onChange: (f: HistoryFilter) => void;
}) {
  return (
    <ToggleGroup
      aria-label="Filter the History"
      size="sm"
      // the filters wrap on a narrow screen instead of running off it
      className="mb-3 max-w-full flex-wrap"
      value={[value]}
      onValueChange={([next]) => {
        const picked = HISTORY_FILTERS.find((f) => f.value === next);
        if (picked) onChange(picked.value);
      }}
    >
      {HISTORY_FILTERS.map((f) => (
        <ToggleGroupItem key={f.value} value={f.value}>
          {f.label}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

/** What a feed that isn't the visitor's own says while it holds nothing. */
const emptyOf = ({ questId, claimId, account }: ActivityFeedOptions) => {
  if (account)
    return "Nothing yet. What they propose, back and vote on will appear here.";
  if (questId)
    return "No activity yet. Submissions and votes on this quest will appear here as they happen.";
  return claimId
    ? "No activity yet. The stakes on it will appear here as they happen."
    : "No activity yet. What people propose, back and vote on will appear here as it happens.";
};

/** When a line's newest event was. */
const timeOf = (item: ActivityLine): Date => {
  if (item.kind === "end") return item.quest.end;
  if (item.kind === "cast") return item.at;
  return item.kind === "batch" ? item.events[0].at : item.event.at;
};

const idOf = (item: ActivityLine): string => {
  if (item.kind === "end") return `end:${item.quest.id}`;
  return item.kind === "event" ? item.event.id : item.id;
};

const eventsOf = (item: ActivityLine): readonly ActivityEvent[] => {
  if (item.kind === "end") return [];
  if (item.kind === "cast") return item.votes;
  return item.kind === "batch" ? item.events : [item.event];
};

/** The lines with the ends of the quests among them, as far back as `since` when the lines stop there. */
const withEnds = (
  items: readonly ActivityLine[],
  ended: readonly EndedQuest[],
  since: Date | undefined,
): ActivityLine[] =>
  [
    ...items,
    ...ended
      .filter(({ end }) => !since || end >= since)
      .map((quest) => ({ kind: "end" as const, quest })),
  ].sort((a, b) => timeOf(b).getTime() - timeOf(a).getTime());

/** The lines of each day, the newest first, as they come. */
function byDay(
  items: readonly ActivityLine[],
): Array<{ day: Date; items: ActivityLine[] }> {
  const days = new Map<string, { day: Date; items: ActivityLine[] }>();
  for (const item of items) {
    const day = timeOf(item);
    const key = day.toDateString();
    const known = days.get(key);
    if (known) known.items.push(item);
    else days.set(key, { day, items: [item] });
  }
  return [...days.values()];
}

export interface ActivityFeedProps extends Omit<
  ActivityFeedOptions,
  "isWholeQuest"
> {
  /** What it is called, "Activity". */
  title: string;
  /** When it is a page of its own: what the page says, and what it is filtered by. */
  page?: { intro: string; controls: ReactNode };
  /** False on the page of someone else, by their `account`. */
  isOwn?: boolean;
  /** The quests that ended, among the ones it tells of: a line at the close of each says who won. */
  ended?: readonly EndedQuest[];
  /**
   * How many lines show before one asks for the rest, on the page of an item.
   * Without it, every line shows, under its day.
   */
  preview?: number;
}

/**
 * The activity, live (glossary, Activity), of the whole DAO or of one item,
 * someone's among them. What one transaction did to several items is one
 * line (ADR 0170), and so are the votes a delegate cast in one (ADRs 0024,
 * 0025). The visitor's own, their History, has filters by role.
 */
export function ActivityFeed({
  title,
  page,
  isOwn,
  ended = [],
  preview,
  questId,
  claimId,
  account,
  kinds,
  limit = 50,
}: ActivityFeedProps) {
  const isHistory = isOwn ?? !!account;
  const { members } = useQuestMembers();
  const { events, loading, status, freshIds, redeemedTxs, castBy } =
    useActivityFeed({
      questId,
      isWholeQuest: true,
      claimId,
      account,
      kinds,
      limit,
      candidates: members,
    });
  const [isWhole, setIsWhole] = useState(false);
  const [filter, setFilter] = useState<HistoryFilter>("all");
  const now = useNow(30_000);
  const { nameOf } = useAccountNames(Object.values(castBy));
  const dayId = useId();
  // the redeemed transactions and the role filters are a wallet's (ADR 0024)
  const items = useMemo(
    () =>
      groupHistory(events, { castBy, wallet: account ?? null, redeemedTxs }),
    [account, events, castBy, redeemedTxs],
  );
  const done = useMemo(
    () =>
      isHistory && account ? filterHistory(items, filter, account) : items,
    [isHistory, account, items, filter],
  );
  const isCut = events.length >= limit;
  const shown = withEnds(done, ended, isCut ? events.at(-1)?.at : undefined);
  const visible = preview && !isWhole ? shown.slice(0, preview) : shown;

  const place: ActivityPlace = {
    questId,
    claimId,
    you: isHistory ? account : undefined,
    isMember: (address) => members.some((m) => m === address),
    nameOf,
    now: preview ? now : undefined,
  };
  const rows = (of: readonly ActivityLine[]) =>
    of.map((item) => (
      <ActivityRow
        key={idOf(item)}
        item={item}
        place={place}
        isFresh={eventsOf(item).some((event) => freshIds.has(event.id))}
      />
    ));
  const Title = page ? "h1" : "h2";
  const DayTitle = page ? "h2" : "h3";

  return (
    <section aria-label={title}>
      <div className="flex items-center justify-between gap-3">
        <Title
          className={`font-semibold text-contrast ${page ? "text-3xl tracking-tight" : "text-xl"}`}
        >
          {title}
        </Title>
        <StatusBadge status={status} />
      </div>
      {page && (
        <>
          <p className="mt-2 max-w-prose text-base leading-relaxed text-muted">
            {page.intro}
          </p>
          <div className="mt-6">{page.controls}</div>
        </>
      )}
      <div className={page ? "mt-5" : "mt-3"}>
        {isHistory && !loading && (
          <HistoryChips value={filter} onChange={setFilter} />
        )}
        {loading ? (
          <FeedSkeleton rows={preview ? 3 : 8} />
        ) : status === "error" && events.length === 0 ? (
          <p className={EMPTY}>
            Activity is unavailable right now. Check your connection and refresh
            the page.
          </p>
        ) : shown.length === 0 ? (
          <p className={EMPTY}>
            {isHistory
              ? HISTORY_FILTERS.find((f) => f.value === filter)?.empty
              : emptyOf({ questId, claimId, account })}
          </p>
        ) : (
          <div aria-live="polite">
            {preview ? (
              <ol aria-label={`${title} events`}>{rows(visible)}</ol>
            ) : (
              <div className="space-y-6">
                {byDay(visible).map(({ day, items: ofDay }, i) => (
                  <div key={day.toDateString()}>
                    <DayTitle
                      id={`${dayId}-${i}`}
                      className="mb-1 text-sm font-medium text-contrast"
                    >
                      {dayName(day, now)}
                    </DayTitle>
                    <ol aria-labelledby={`${dayId}-${i}`}>{rows(ofDay)}</ol>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
        {visible.length < shown.length && (
          <Button
            variant="outline"
            size="sm"
            className="mt-3"
            onClick={() => setIsWhole(true)}
          >
            {isCut
              ? `Show the last ${shown.length}`
              : `Show all ${shown.length}`}
          </Button>
        )}
      </div>
    </section>
  );
}

function FeedSkeleton({ rows }: { rows: number }) {
  return (
    <ul>
      {Array.from({ length: rows }, (_, i) => (
        <li key={i} className="flex items-center gap-3 py-2">
          <Skeleton className="size-5 rounded-full" />
          <Skeleton className="h-4 w-2/3 rounded-sm" />
        </li>
      ))}
    </ul>
  );
}
