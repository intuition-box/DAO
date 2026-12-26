import type { HistoryFilter } from "@intuition-box/core/delegation/history-casts";
import { z } from "zod";

import { useView } from "@/components/use-view";
import { ViewNote } from "@/components/view";
import { viewChoice } from "@/components/view-choice";
import { viewAddress } from "@/components/view-state";

import { LINE_GROUPS } from "./activity-line";
import { ActivityOffline } from "./activity-offline";
import { ActivityView } from "./activity-view";
import { LiveStatus } from "./live-status";
import { useActivityLines } from "./use-activity-lines";

/** What the History can be narrowed to (ADR 0024), by the visitor's role in it, and what each says while it is empty. */
const ROLES: Record<
  HistoryFilter,
  { label: string; none: string; body: string }
> = {
  all: {
    label: "All",
    none: "No activity yet",
    body: "What you propose, back and vote on, the votes you cast for others and the ones cast for you will appear here.",
  },
  mine: {
    label: "My own",
    none: "Nothing of your own yet",
    body: "Your proposals, stakes, votes and entries show here.",
  },
  "for-others": {
    label: "Cast for others",
    none: "No votes cast for others yet",
    body: "Votes you cast with a delegation show here.",
  },
  "for-me": {
    label: "Cast for me",
    none: "No votes cast for you yet",
    body: "Votes your delegates cast with your voting account show here.",
  },
};

// the keys of the object above, which `Object.keys` types as any text
const ROLE_NAMES = Object.keys(ROLES) as [HistoryFilter, ...HistoryFilter[]];

const HISTORY_VIEW = viewAddress(
  "role",
  z.object({
    role: z.enum(ROLE_NAMES).catch("all"),
    group: z.enum(LINE_GROUPS).catch("day"),
  }),
);

/** How many of the latest events it reads, whatever their role. */
const LIMIT = 50;

export interface HistoryTabProps {
  /** The visitor's wallet. */
  account?: string;
}

/** What the visitor did, and what was done in their name (glossary, Activity): the activity that is theirs, by their role in it. */
export function HistoryTab({ account }: HistoryTabProps) {
  const controls = useView(HISTORY_VIEW);
  const { role } = controls.view;
  const activity = useActivityLines({ account, role, limit: LIMIT });
  const { none, body } = ROLES[role];
  return (
    <section aria-labelledby="history-title">
      <div className="mb-4 flex min-h-7 items-center justify-between gap-3">
        <h2 id="history-title" className="text-xl font-semibold text-contrast">
          History
        </h2>
        <LiveStatus status={activity.status} />
      </div>
      <ActivityView
        noun="your history"
        isSection
        activity={activity}
        controls={controls}
        you={account}
        tabs={viewChoice<HistoryFilter>({
          label: "Filter the History",
          value: role,
          options: ROLE_NAMES.map((value) => ({
            value,
            label: ROLES[value].label,
          })),
          onPick: (next) => controls.change({ role: next }),
        })}
        empty={
          activity.isOffline ? (
            <ActivityOffline />
          ) : activity.isCut ? (
            <ViewNote title="None in your latest activity">
              The History reads your last {LIMIT} events. There may be one
              before them.
            </ViewNote>
          ) : (
            <ViewNote title={none}>{body}</ViewNote>
          )
        }
      />
    </section>
  );
}
