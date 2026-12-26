import { ValuePage } from "@/dao/value-page";
import { getUser } from "@/lib/auth.server";
import { itemMeta } from "@/lib/page-meta";
import { skipQueryChanges } from "@/lib/skip-query-changes";

import type { Route } from "./+types/value";

export async function loader({ request, params }: Route.LoaderArgs) {
  const user = await getUser(request);
  return {
    // the value's atom, by its term ID, which the graph writes in lower case
    id: params.id.toLowerCase(),
    userAddress: user?.wallet?.address ?? undefined,
  };
}

// only the composer's params change on this page
export const shouldRevalidate = skipQueryChanges;

export const meta: Route.MetaFunction = ({ matches }) =>
  itemMeta(
    "Value",
    "What it means, who proposed it, and the stakes that say whether Intuition Box should hold it.",
    matches,
  );

export default function Value({ loaderData }: Route.ComponentProps) {
  return <ValuePage id={loaderData.id} userAddress={loaderData.userAddress} />;
}
