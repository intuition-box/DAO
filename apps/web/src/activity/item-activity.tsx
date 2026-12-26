import { Skeleton } from "@waveso/ui/skeleton";

import { WhenNear } from "@/components/when-near";

import { ACTIVITY_SECTION } from "./activity-section";
import { LatestActivity, type LatestActivityProps } from "./latest-activity";

/**
 * The activity that closes an item's page, read as one gets near it: a quest's
 * (`questId`, and itself in `ended` once it has), a value's or a budget line's
 * (`claimId`), or someone's, what they did (`account`) and what was done about
 * their membership (`claimId`).
 */
export function ItemActivity(item: LatestActivityProps) {
  return (
    // its heading says whether it is live, so it is its own
    <div id={ACTIVITY_SECTION.id} className="scroll-mt-6">
      <WhenNear fallback={<Skeleton className="h-72 rounded-lg" />}>
        <LatestActivity {...item} />
      </WhenNear>
    </div>
  );
}
