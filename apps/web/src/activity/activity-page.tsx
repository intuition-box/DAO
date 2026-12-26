import { ITEM_KINDS, type ItemKind } from "@intuition-box/core/dao/activity";
import { z } from "zod";

import { PageHeader } from "@/components/page-header";
import { useView } from "@/components/use-view";
import { ViewNote } from "@/components/view";
import { viewChoice } from "@/components/view-choice";
import { viewAddress } from "@/components/view-state";
import { useEndedQuests } from "@/quests/use-quests";

import { LINE_GROUPS } from "./activity-line";
import { ActivityOffline } from "./activity-offline";
import { ActivityView } from "./activity-view";
import { LiveStatus } from "./live-status";
import { useActivityLines } from "./use-activity-lines";

/** What the page can be narrowed to, as `?type=` says it, in the sidebar's order. A quest's entries go with it. */
const TYPES = {
  quests: { label: "Quests", kinds: ["quest", "entry"] },
  values: { label: "Values", kinds: ["value"] },
  members: { label: "Members", kinds: ["member"] },
  budget: { label: "Budget", kinds: ["budgetLine"] },
} as const satisfies Record<
  string,
  { label: string; kinds: readonly ItemKind[] }
>;

type Type = keyof typeof TYPES;
// the keys of the object above, which `Object.keys` types as any text
const TYPE_NAMES = Object.keys(TYPES) as [Type, ...Type[]];

const ACTIVITY_VIEW = viewAddress(
  "type",
  z.object({
    /** One type of item, or all of them. */
    type: z.enum(TYPE_NAMES).nullable().catch(null),
    group: z.enum(LINE_GROUPS).catch("day"),
  }),
);

/** How many of the latest events the page reads. */
const LIMIT = 100;

/** Everything people do in the DAO, newest first, or what they do on one content type. */
export function ActivityPage() {
  const controls = useView(ACTIVITY_VIEW);
  const { type } = controls.view;
  const kinds: readonly ItemKind[] = type ? TYPES[type].kinds : ITEM_KINDS;
  const ended = useEndedQuests();
  const activity = useActivityLines({
    kinds,
    ended: kinds.includes("quest") ? ended : undefined,
    limit: LIMIT,
  });

  return (
    <div className="w-full py-6">
      <PageHeader
        title="Activity"
        aside={<LiveStatus status={activity.status} />}
      >
        What people propose, back and vote on in the DAO, as it happens on the
        graph.
      </PageHeader>
      <div className="mt-6">
        <ActivityView
          noun="activity"
          activity={activity}
          controls={controls}
          tabs={viewChoice<Type | null>({
            label: "Show the activity of",
            value: type,
            options: [
              { value: null, label: "All" },
              ...TYPE_NAMES.map((value) => ({
                value,
                label: TYPES[value].label,
              })),
            ],
            onPick: (next) => controls.change({ type: next }),
          })}
          empty={
            activity.isOffline ? (
              <ActivityOffline />
            ) : (
              <ViewNote title="No activity yet">
                What people propose, back and vote on will appear here as it
                happens.
              </ViewNote>
            )
          }
        />
      </div>
    </div>
  );
}
