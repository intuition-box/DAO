import { data, isRouteErrorResponse, useRouteError } from "react-router";

import { getAddress, isAddress } from "viem";

import { shortAddress } from "@/components/account";
import { ErrorPage } from "@/components/error-page";
import { PageTitle } from "@/components/page-title";
import { getUser } from "@/lib/auth.server";
import { itemMeta } from "@/lib/page-meta";
import { skipQueryChanges } from "@/lib/skip-query-changes";
import { NoOneHere } from "@/members/no-one-here";
import { PersonPage } from "@/members/person-page";

import type { Route } from "./+types/member";

export async function loader({ request, params }: Route.LoaderArgs) {
  // any case is the same account: the page works on the checksummed one
  if (!isAddress(params.address, { strict: false }))
    throw data("No account at this address", { status: 404 });
  const user = await getUser(request);
  return {
    address: getAddress(params.address),
    userAddress: user?.wallet?.address ?? undefined,
  };
}

// only the composer's params change on this page
export const shouldRevalidate = skipQueryChanges;

export const meta: Route.MetaFunction = ({ loaderData, matches }) =>
  itemMeta(
    loaderData ? shortAddress(loaderData.address) : "Members",
    "Who they are on the Intuition graph, and whether they should be a member of intuition.box.",
    matches,
  );

export default function Member({ loaderData }: Route.ComponentProps) {
  return (
    <PersonPage
      address={loaderData.address}
      userAddress={loaderData.userAddress}
    />
  );
}

export function ErrorBoundary() {
  const error = useRouteError();
  if (!isRouteErrorResponse(error) || error.status !== 404)
    return <ErrorPage routeName="members/$address" />;
  return (
    <div className="w-full py-6">
      <PageTitle name="Members" />
      <h1 className="sr-only">Members</h1>
      <NoOneHere />
    </div>
  );
}
