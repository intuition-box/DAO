import { ValuesPage } from "@/dao/values-page";
import { getUser } from "@/lib/auth.server";
import { pageMeta } from "@/lib/page-meta";
import { skipQueryChanges } from "@/lib/skip-query-changes";

import type { Route } from "./+types/values";

export async function loader({ request }: Route.LoaderArgs) {
  const user = await getUser(request);
  return { userAddress: user?.wallet?.address ?? undefined };
}

// the view's filters live in the query
export const shouldRevalidate = skipQueryChanges;

export const meta: Route.MetaFunction = ({ matches }) =>
  pageMeta(
    "Values",
    "What Intuition Box stands for: the values its members propose and back with a stake, on the Intuition graph.",
    matches,
  );

export default function Values({ loaderData }: Route.ComponentProps) {
  return <ValuesPage userAddress={loaderData.userAddress} />;
}
