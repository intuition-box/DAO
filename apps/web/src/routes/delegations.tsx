import { DelegationsPage } from "@/delegation/delegations-page";
import { pageMeta } from "@/lib/page-meta";

import type { Route } from "./+types/delegations";

export const meta: Route.MetaFunction = ({ matches }) =>
  pageMeta(
    "Delegations",
    "Who lends their voice to whom in the intuition.box DAO, read from the delegations published on the Intuition graph.",
    matches,
  );

export default function Delegations() {
  return <DelegationsPage />;
}
