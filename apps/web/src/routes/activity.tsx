import { ActivityPage } from "@/activity/activity-page";
import { pageMeta } from "@/lib/page-meta";

import type { Route } from "./+types/activity";

export const meta: Route.MetaFunction = ({ matches }) =>
  pageMeta(
    "Activity",
    "What people propose, back and vote on in the Intuition Box DAO, as it happens on the Intuition graph.",
    matches,
  );

export default function Activity() {
  return <ActivityPage />;
}
