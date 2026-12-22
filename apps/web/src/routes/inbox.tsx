import { InboxPage } from "@/inbox/inbox-page";
import { getUser } from "@/lib/auth.server";
import { pageMeta } from "@/lib/page-meta";
import { skipQueryChanges } from "@/lib/skip-query-changes";

import type { Route } from "./+types/inbox";

export async function loader({ request }: Route.LoaderArgs) {
  const user = await getUser(request);
  return { userAddress: user?.wallet?.address ?? undefined };
}

// the peek lives in the query
export const shouldRevalidate = skipQueryChanges;

export const meta: Route.MetaFunction = ({ matches }) =>
  pageMeta(
    "Inbox",
    "What happened to what is yours in the Intuition Box DAO, and what you can still do about it.",
    matches,
  );

export default function Inbox({ loaderData }: Route.ComponentProps) {
  return <InboxPage userAddress={loaderData.userAddress} />;
}
