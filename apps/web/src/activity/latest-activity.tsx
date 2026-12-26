import { useState } from "react";

import { Button } from "@waveso/ui/button";
import { Skeleton } from "@waveso/ui/skeleton";

import { useNow } from "@/lib/use-now";

import { ActivityRow, type ActivityPlace } from "./activity-row";
import { ACTIVITY_SECTION } from "./activity-section";
import { LiveStatus } from "./live-status";
import {
  useActivityLines,
  type ActivityLinesOptions,
} from "./use-activity-lines";

/** Lines shown before one asks for the rest. */
const PREVIEW = 10;

export type LatestActivityProps = Pick<
  ActivityLinesOptions,
  "questId" | "claimId" | "account" | "ended"
>;

/** What it says while it holds nothing. */
const emptyOf = ({ questId, account }: LatestActivityProps) => {
  if (account)
    return "Nothing yet. What they propose, back and vote on will appear here.";
  return questId
    ? "No activity yet. Submissions and votes on this quest will appear here as they happen."
    : "No activity yet. The stakes on it will appear here as they happen.";
};

/**
 * The latest activity of an item or of someone, on their page: a few lines,
 * the newest first, and the rest when one asks for it. The whole of it by day
 * is the Activity page's.
 */
export function LatestActivity(item: LatestActivityProps) {
  const { questId, claimId } = item;
  const { lines, isCut, isLoading, isOffline, status, ...activity } =
    useActivityLines({ ...item, limit: 100 });
  const [isWhole, setIsWhole] = useState(false);
  const now = useNow(30_000);
  const place: ActivityPlace = {
    questId,
    claimId,
    isMember: activity.isMember,
    nameOf: activity.nameOf,
    imageOf: activity.imageOf,
    now,
  };
  const shown = isWhole ? lines : lines.slice(0, PREVIEW);

  return (
    <section aria-label={ACTIVITY_SECTION.title}>
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-xl font-semibold text-contrast">
          {ACTIVITY_SECTION.title}
        </h2>
        <LiveStatus status={status} />
      </div>
      <div className="mt-3">
        {isLoading ? (
          <LinesSkeleton />
        ) : lines.length === 0 ? (
          <p className="rounded-lg border border-dashed border-edge px-4 py-8 text-center text-sm text-muted">
            {isOffline
              ? "Activity is unavailable right now. Check your connection and refresh the page."
              : emptyOf(item)}
          </p>
        ) : (
          // out by the rows' own padding, so what they say lines up with the title
          <ul
            aria-label={`${ACTIVITY_SECTION.title} events`}
            aria-live="polite"
            className="-mx-3"
          >
            {shown.map((line) => (
              <ActivityRow
                key={line.id}
                line={line}
                place={place}
                isFresh={activity.isFresh(line)}
              />
            ))}
          </ul>
        )}
        {shown.length < lines.length && (
          <Button
            variant="outline"
            size="sm"
            className="mt-3"
            onClick={() => setIsWhole(true)}
          >
            {isCut
              ? `Show the last ${lines.length}`
              : `Show all ${lines.length}`}
          </Button>
        )}
      </div>
    </section>
  );
}

function LinesSkeleton() {
  return (
    <ul>
      {[0, 1, 2].map((i) => (
        <li key={i} className="flex items-center gap-2.5 py-2.5">
          <Skeleton className="size-5 rounded-full" />
          <Skeleton className="h-4 w-2/3 rounded-sm" />
        </li>
      ))}
    </ul>
  );
}
